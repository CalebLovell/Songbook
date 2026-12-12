import csv
import os
import tempfile
import unittest
from unittest.mock import patch

from scripts.utils import helpers
from scripts.utils.helpers import MODEL_PATH, get_language, get_model_labels
from scripts.utils.v3_labels import V3_LABELS_FILE, V3_MODEL_NAME, load_v3_labels, v3_names
from tests.helpers import Settings

HAVE_V3 = os.path.exists(os.path.join(MODEL_PATH, V3_LABELS_FILE))


def settings(model=V3_MODEL_NAME, lang='en'):
    s = Settings.with_defaults()
    s['MODEL'] = model
    s['DATABASE_LANG'] = lang
    return s


@unittest.skipUnless(HAVE_V3, 'V3 labels not downloaded (run station/scripts/install_v3_model.sh)')
class TestV3Labels(unittest.TestCase):
    def test_v3_labels_are_scientific_names_in_order(self):
        with patch('scripts.utils.helpers._load_settings', return_value=settings()):
            labels = get_model_labels()
        self.assertEqual(len(labels), 11725)
        self.assertEqual(labels[5130], 'Homo sapiens')
        self.assertEqual(labels[0], 'Abeillia abeillei')

    def test_v3_names_use_language_then_fallback(self):
        self.assertEqual(v3_names('en')['Leuconotopicus villosus'], 'Hairy Woodpecker')
        with open(os.path.join(MODEL_PATH, V3_LABELS_FILE), encoding='utf-8') as f:
            row = next(r for r in csv.DictReader(f) if not r['common_name_de'])
        self.assertEqual(v3_names('de')[row['scientific_name']], row['common_name'])

    def test_get_language_follows_the_model(self):
        with patch('scripts.utils.helpers._load_settings', return_value=settings(lang='en')):
            self.assertEqual(get_language()['Homo sapiens'], 'Human')

    def test_cached_rows_keep_only_needed_columns(self):
        self.assertEqual(set(load_v3_labels()[0]),
                         {'scientific_name', 'birdnet_id', 'taxon_group', 'common_name'})

    def test_station_language_codes_map_to_csv_columns(self):
        with open(os.path.join(MODEL_PATH, V3_LABELS_FILE), encoding='utf-8') as f:
            row = next(r for r in csv.DictReader(f) if r['common_name_zh-CN'] and r['common_name_zh'])
        self.assertEqual(v3_names('zh_CN')[row['scientific_name']], row['common_name_zh-CN'])
        self.assertEqual(v3_names('zh_TW')[row['scientific_name']], row['common_name_zh'])


class TestConfigWithoutModel(unittest.TestCase):
    """Stations installed since 2026-11-06 have no MODEL line; they must stay on V2.4."""

    def test_missing_model_line_means_v2_4(self):
        with tempfile.NamedTemporaryFile('w', suffix='.conf', delete=False) as f:
            f.write('LATITUDE=1\nDATABASE_LANG=en\n')
        try:
            helpers.get_settings(f.name, force_reload=True)
            self.assertEqual(len(get_model_labels()), 6522)
        finally:
            helpers._settings = None
            os.unlink(f.name)


class TestV2_4LabelsUnchanged(unittest.TestCase):
    def test_v2_4_labels_unchanged(self):
        with patch('scripts.utils.helpers._load_settings',
                   return_value=settings(model='BirdNET_GLOBAL_6K_V2.4_Model_FP16')):
            self.assertEqual(len(get_model_labels()), 6522)


if __name__ == '__main__':
    unittest.main()
