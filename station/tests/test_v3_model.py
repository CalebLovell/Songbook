import os
import unittest
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

from scripts.utils import analysis
from scripts.utils.helpers import MODEL_PATH
from scripts.utils.models import BirdNetV3, get_model
from scripts.utils.v3_labels import V3_MODEL_NAME
from tests.helpers import TESTDATA, Settings

HAVE_V3 = os.path.exists(os.path.join(MODEL_PATH, f'{V3_MODEL_NAME}.tflite'))


def v3_settings(**overrides):
    s = Settings.with_defaults()
    s.update({'MODEL': V3_MODEL_NAME, 'SF_THRESH': 0.03, **overrides})
    return s


@unittest.skipUnless(HAVE_V3, 'V3 model not downloaded (run station/scripts/install_v3_model.sh)')
class TestBirdNetV3(unittest.TestCase):
    def setUp(self):
        analysis.MODEL = None

    def tearDown(self):
        analysis.MODEL = None

    def test_get_model_picks_v3(self):
        with patch('scripts.utils.helpers._load_settings', return_value=v3_settings()):
            self.assertIsInstance(get_model(), BirdNetV3)

    def test_v3_predicts_all_classes(self):
        with patch('scripts.utils.helpers._load_settings', return_value=v3_settings()):
            model = get_model()
        p = model.predict(np.zeros(3 * 32000, dtype='float32'))
        self.assertEqual(len(p), 11725)
        self.assertTrue(all(0.0 <= score <= 1.0 for _, score in p))
        self.assertGreaterEqual(p[0][1], p[-1][1])

    def test_sensitivity_1_is_identity(self):
        with patch('scripts.utils.helpers._load_settings', return_value=v3_settings(SENSITIVITY=1.0)):
            model = get_model()
        rng = np.random.default_rng(0)
        chunk = rng.uniform(-0.1, 0.1, 3 * 32000).astype('float32')
        scaled = dict(model.predict(chunk))
        raw = model.raw_scores(chunk)
        for i in np.argsort(raw)[::-1][:20]:
            self.assertAlmostEqual(scaled[model.labels[i]], float(raw[i]), places=5)

    def test_v3_reads_audio_at_32khz(self):
        chunks = analysis.readAudioData(os.path.join(TESTDATA, 'Pica pica_30s.wav'), 0.0, 32000, 3)
        self.assertEqual(len(chunks), 10)
        self.assertTrue(all(len(c) == 96000 for c in chunks))

    @patch('scripts.utils.analysis.loadCustomSpeciesList', return_value=[])
    def test_v3_finds_magpie(self, _):
        recording = SimpleNamespace(file_name=os.path.join(TESTDATA, 'Pica pica_30s.wav'),
                                    file_date=datetime(2024, 2, 24, 16, 19, 37), week=8)
        settings = v3_settings(LATITUDE=52.1, LONGITUDE=5.1, CONFIDENCE=0.25)
        with patch('scripts.utils.helpers._load_settings', return_value=settings):
            detections = analysis.run_analysis(recording)
        self.assertIn('Pica pica', {d.scientific_name for d in detections})


if __name__ == '__main__':
    unittest.main()
