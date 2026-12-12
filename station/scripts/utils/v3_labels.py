"""Labels and names for BirdNET+ V3.0, read from the model's labels CSV."""
import csv
import functools
import logging
import os

V3_MODEL_NAME = 'BirdNET+_V3.0_Global_12K_FP16_pruned'
V3_LABELS_FILE = 'BirdNET+_V3.0_Global_12K_Labels.csv'
_MODEL_PATH = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'model'))
_KEPT_COLUMNS = ('scientific_name', 'birdnet_id', 'taxon_group', 'common_name')
# The station's language codes where the CSV names its column differently
_LANGUAGE_COLUMNS = {'zh_CN': 'zh-CN', 'zh_TW': 'zh'}

log = logging.getLogger(__name__)


def is_v3():
    from .helpers import get_settings
    return get_settings().get('MODEL') == V3_MODEL_NAME


def _read_columns(columns):
    with open(os.path.join(_MODEL_PATH, V3_LABELS_FILE), encoding='utf-8', newline='') as f:
        reader = csv.DictReader(f)
        present = [c for c in columns if c in reader.fieldnames]
        return present, tuple({c: row[c] for c in present} for row in reader)


@functools.lru_cache(maxsize=1)
def load_v3_labels():
    """The CSV's rows in model output order, with only the columns the station uses."""
    return _read_columns(_KEPT_COLUMNS)[1]


@functools.lru_cache(maxsize=2)
def v3_names(language):
    """Scientific name -> common name in `language`, or the default common name."""
    column = f'common_name_{_LANGUAGE_COLUMNS.get(language, language)}'
    present, rows = _read_columns(('scientific_name', column))
    if column not in present:
        log.warning('BirdNET+ V3 has no %s names; using its default common names', language)
    return {row['scientific_name']: (row.get(column) or common['common_name'])
            for row, common in zip(rows, load_v3_labels())}
