import csv
import os
import unittest
from unittest.mock import patch

from scripts.utils.helpers import MODEL_PATH, get_language, get_model_labels
from scripts.utils.v3_labels import V3_LABELS_FILE, V3_MODEL_NAME, v3_names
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


class TestV2_4LabelsUnchanged(unittest.TestCase):
    def test_v2_4_labels_unchanged(self):
        with patch('scripts.utils.helpers._load_settings',
                   return_value=settings(model='BirdNET_GLOBAL_6K_V2.4_Model_FP16')):
            self.assertEqual(len(get_model_labels()), 6522)


if __name__ == '__main__':
    unittest.main()
