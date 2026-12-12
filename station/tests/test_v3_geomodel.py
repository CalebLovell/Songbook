import os
import unittest
from datetime import date

from scripts.utils.helpers import MODEL_PATH
from scripts.utils.models import V3GeoModel, week48
from scripts.utils.v3_labels import V3_LABELS_FILE, load_v3_labels

HAVE_V3 = os.path.exists(os.path.join(MODEL_PATH, V3_LABELS_FILE))
HOME = (39.3434, -84.4009)


class TestWeek48(unittest.TestCase):
    def test_week48_bounds(self):
        self.assertEqual(week48(date(2026, 1, 1)), 1)
        self.assertEqual(week48(date(2026, 2, 28)), 8)
        self.assertEqual(week48(date(2026, 3, 8)), 10)
        self.assertEqual(week48(date(2026, 12, 31)), 48)


@unittest.skipUnless(HAVE_V3, 'V3 labels not downloaded (run station/scripts/install_v3_model.sh)')
class TestV3GeoModel(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.labels = [row['scientific_name'] for row in load_v3_labels()]

    def species(self, lat, lon, week, thresh=0.03):
        geo = V3GeoModel(thresh)
        geo.set_meta_data(lat, lon, week)
        return geo.get_species_list(self.labels)

    def test_home_station_winter_list(self):
        allowed = self.species(*HOME, 1)
        self.assertIn('Cardinalis cardinalis', allowed)
        self.assertNotIn('Emberiza hortulana', allowed)
        self.assertTrue(200 <= len(allowed) <= 260, len(allowed))

    def test_non_animal_sounds_pass_and_uncovered_animals_blocked(self):
        allowed = set(self.species(*HOME, 20))
        self.assertIn('Chainsaw', allowed)
        geo_ids = {line.split('\t')[0] for line in open(
            os.path.join(MODEL_PATH, 'BirdNET+_Geomodel_V3.0.5_Global_14K_Labels.txt'), encoding='utf-8')}
        uncovered = next(r for r in load_v3_labels()
                         if r['birdnet_id'] not in geo_ids and r['taxon_group'] == 'Aves')
        self.assertNotIn(uncovered['scientific_name'], allowed)

    def test_unset_location_allows_everything(self):
        # 0, 0 means the location was never set; an empty list lets run_analysis allow all species.
        self.assertEqual(self.species(0, 0, 20), [])

    def test_threshold_applies(self):
        self.assertLess(len(self.species(*HOME, 20, thresh=0.25)), len(self.species(*HOME, 20, thresh=0.03)))


if __name__ == '__main__':
    unittest.main()
