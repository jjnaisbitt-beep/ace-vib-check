# Reads one MATLAB v5 .mat file (the format of the U. Ottawa sets) and writes every numeric array as float32 little-endian,
# one file per channel, plus meta.json. Run it isolated, with the paths as arguments (the data files are untrusted):
#   python3 -I tools/eval-public/mat2bin.py <file.mat> <outdir>
# A 2-D array with more than one column is split into columns (name__0, name__1, ...). Scalars go into meta.json.
# MATLAB v7.3 files are HDF5 and need h5py, which this script does not use: it says so and exits 2.
import json, os, sys

def main():
    src, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    try:
        import numpy as np
        from scipy.io import loadmat
    except ImportError as e:
        print(json.dumps({'error': 'needs numpy and scipy: ' + str(e)})); sys.exit(2)
    try:
        m = loadmat(src, squeeze_me=True, struct_as_record=False)
    except NotImplementedError:
        print(json.dumps({'error': 'MATLAB v7.3 (HDF5) file: needs h5py, not read'})); sys.exit(2)
    except Exception as e:
        print(json.dumps({'error': 'could not read: ' + type(e).__name__ + ': ' + str(e)[:200]})); sys.exit(2)
    meta = {'vars': [], 'scalars': {}, 'skipped': []}
    for k, v in m.items():
        if k.startswith('__'):
            continue
        a = np.asarray(v) if not hasattr(v, '_fieldnames') else None
        if a is None or a.dtype.kind not in 'fiub':
            meta['skipped'].append({'name': k, 'type': type(v).__name__}); continue
        if a.ndim == 0 or a.size == 1:
            meta['scalars'][k] = float(a.reshape(-1)[0]); continue
        cols = [(k, a.reshape(-1))] if a.ndim == 1 or min(a.shape) == 1 else \
               [('%s__%d' % (k, i), a[:, i] if a.shape[0] >= a.shape[1] else a[i, :]) for i in range(min(a.shape))] if a.ndim == 2 else []
        if not cols:
            meta['skipped'].append({'name': k, 'shape': list(a.shape)}); continue
        for name, col in cols:
            col = np.ascontiguousarray(col, dtype='<f4')
            fn = name.replace('/', '_') + '.f32'
            col.tofile(os.path.join(out, fn))
            meta['vars'].append({'name': name, 'n': int(col.size), 'file': fn, 'shape': list(a.shape),
                                 'min': float(col.min()), 'max': float(col.max()), 'rms': float(np.sqrt(np.mean(col.astype('f8') ** 2)))})
    with open(os.path.join(out, 'meta.json'), 'w') as f:
        json.dump(meta, f)
    print(json.dumps({'ok': True, 'vars': len(meta['vars'])}))

main()
