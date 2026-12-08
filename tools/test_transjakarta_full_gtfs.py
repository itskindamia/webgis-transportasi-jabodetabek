import importlib.util
import json
import pathlib
import tempfile
import unittest
from zipfile import ZipFile,ZIP_DEFLATED

SCRIPT=pathlib.Path(__file__).resolve().parents[1]/"scripts"/"build_transjakarta_gtfs.py"
spec=importlib.util.spec_from_file_location("tjgtfs",SCRIPT)
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

TEST_FEED={
"routes.txt":"route_id,route_short_name,route_long_name,route_desc,route_color,route_type\n1,1,Blok M - Kota,BRT,D62126,3\nJAK12,JAK12,Mikro 12,Mikrotrans,FF0000,3\nX,X,No trips,Non-BRT,008888,3\n",
"trips.txt":"route_id,service_id,trip_id,trip_headsign,direction_id,shape_id\n1,s,A,Kota,0,sh1\n1,s,B,Blok M,1,sh2\nJAK12,s,C,Rawa,0,sh3\n",
"stops.txt":"stop_id,stop_name,stop_lat,stop_lon\nA,Blok M,-6.2,106.8\nB,Kota,-6.15,106.9\nC,Rawa,-6.25,106.85\n",
"stop_times.txt":"trip_id,arrival_time,departure_time,stop_id,stop_sequence\nA,05:00:00,05:00:00,A,1\nA,05:20:00,05:20:00,B,2\nB,06:00:00,06:00:00,B,1\nB,06:20:00,06:20:00,A,2\nC,10:00:00,10:00:00,A,1\nC,10:10:00,10:10:00,C,2\n",
"shapes.txt":"shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence\nsh1,-6.2,106.8,1\nsh1,-6.15,106.9,2\nsh2,-6.15,106.9,1\nsh2,-6.2,106.8,2\nsh3,-6.2,106.8,1\nsh3,-6.25,106.85,2\n"
}

class FullGtfsTest(unittest.TestCase):
    def test_all_routes_included_and_patterns_preserved(self):
        with tempfile.TemporaryDirectory() as folder:
            folder=pathlib.Path(folder);zip_path=folder/"test_gtfs.zip"
            with ZipFile(zip_path,"w",ZIP_DEFLATED) as z:
                for name,content in TEST_FEED.items():z.writestr(name,content)
            manifest=module.build(zip_path,folder/"out",module.SOURCE,"2026-12-08")
            index=json.loads((folder/"out"/"transjakarta-index.json").read_text())
            detail=json.loads((folder/"out"/"transjakarta-patterns.json").read_text())
            self.assertEqual(manifest["routes"],3)
            self.assertEqual(manifest["trips"],3)
            self.assertEqual(manifest["stops"],3)
            self.assertEqual(manifest["route_patterns"],3)
            self.assertEqual(len(index["segments"]),3)
            self.assertTrue(any(r["gtfs_route_id"]=="X" and not r["has_shape"] for r in index["routes"]))
            self.assertEqual(next(r for r in index["routes"] if r["gtfs_route_id"]=="JAK12")["category"],"Mikrotrans")
            self.assertEqual({p["direction_id"] for p in detail["patterns"]["TJ_1"]},{"0","1"})
            self.assertEqual([x["stopId"] for x in index["stops"]],["A","B","C"])
            self.assertTrue(all(not x.get("geometry") for x in index["routes"]))
            self.assertTrue(all("GTFS" in r["statuses"] for r in index["routes"]))
if __name__=="__main__":unittest.main()
