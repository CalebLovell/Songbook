"""Labels and names for BirdNET+ V3.0, read from the model's labels CSV."""
import csv
import functools
import os

V3_MODEL_NAME = 'BirdNET+_V3.0_Global_12K_FP16_pruned'
V3_LABELS_FILE = 'BirdNET+_V3.0_Global_12K_Labels.csv'
_MODEL_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'model'))


def is_v3():
    from .helpers import get_settings
    return get_settings().get('MODEL') == V3_MODEL_NAME


@functools.lru_cache(maxsize=1)
def load_v3_labels():
    """The CSV's rows in model output order."""
    with open(os.path.join(_MODEL_PATH, V3_LABELS_FILE), encoding='utf-8', newline='') as f:
        return tuple(csv.DictReader(f))


def v3_names(language):
    """Scientific name -> common name in `language`, or the default common name."""
    column = f'common_name_{language}'
    return {row['scientific_name']: (row.get(column) or row['common_name']) for row in load_v3_labels()}
