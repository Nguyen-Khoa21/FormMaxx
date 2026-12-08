"""Read a pickle that may contain only numpy arrays and plain Python data.

A pickle can run any code when it is loaded; this loader refuses every class
except the three numpy needs to rebuild an array, so a downloaded dataset file
can be read without trusting it.
"""

import pickle

import numpy as np

try:  # numpy 2
    from numpy._core.multiarray import _reconstruct
except ImportError:  # numpy 1
    from numpy.core.multiarray import _reconstruct

_ALLOWED = {
    ("numpy.core.multiarray", "_reconstruct"): _reconstruct,
    ("numpy._core.multiarray", "_reconstruct"): _reconstruct,
    ("numpy", "ndarray"): np.ndarray,
    ("numpy", "dtype"): np.dtype,
}


class _Restricted(pickle.Unpickler):
    def find_class(self, module, name):
        try:
            return _ALLOWED[(module, name)]
        except KeyError:
            raise pickle.UnpicklingError(f"refused to load {module}.{name}") from None


def load(path):
    with open(path, "rb") as f:
        return _Restricted(f).load()
