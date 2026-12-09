"""Agreement metrics shared by the analysis scripts.

All scores are on the [0, 1] scale unless stated otherwise; RMSE, MAE and MBE
are returned in percentage points (pp). ICC(2,1) is the two-way random-effects,
absolute-agreement, single-measurement coefficient (McGraw & Wong, 1996), with
its 95% confidence interval computed from the F distribution.
"""
import numpy as np
from scipy import stats


def _mean_squares(y, x):
    m = np.column_stack([y, x]).astype(float)
    n, k = m.shape
    gm = m.mean()
    msr = k * ((m.mean(1) - gm) ** 2).sum() / (n - 1)
    msc = n * ((m.mean(0) - gm) ** 2).sum() / (k - 1)
    mse = ((m - m.mean(1, keepdims=True) - m.mean(0, keepdims=True) + gm) ** 2).sum() / ((n - 1) * (k - 1))
    return n, k, msr, msc, mse


def icc21(y, x):
    """ICC(2,1) point estimate."""
    n, k, msr, msc, mse = _mean_squares(y, x)
    return (msr - mse) / (msr + (k - 1) * mse + k * (msc - mse) / n)


def icc21_ci(y, x, alpha=0.05):
    """ICC(2,1) with its (1 - alpha) confidence interval: (icc, lower, upper)."""
    n, k, msr, msc, mse = _mean_squares(y, x)
    r = (msr - mse) / (msr + (k - 1) * mse + k * (msc - mse) / n)
    a = k * r / (n * (1 - r))
    b = 1 + k * r * (n - 1) / (n * (1 - r))
    v = (a * msc + b * mse) ** 2 / ((a * msc) ** 2 / (k - 1) + (b * mse) ** 2 / ((n - 1) * (k - 1)))
    fl = stats.f.ppf(1 - alpha / 2, n - 1, v)
    fu = stats.f.ppf(1 - alpha / 2, v, n - 1)
    lo = n * (msr - fl * mse) / (fl * (k * msc + (k * n - k - n) * mse) + n * msr)
    hi = n * (fu * msr - mse) / (k * msc + (k * n - k - n) * mse + n * fu * msr)
    return r, lo, hi


def errors_pp(y, x):
    """RMSE, MAE and MBE in percentage points (x = method, y = reference)."""
    e = (np.asarray(x, float) - np.asarray(y, float)) * 100
    return float(np.sqrt((e ** 2).mean())), float(np.abs(e).mean()), float(e.mean())


def summary(y, x):
    """Dict with n, RMSE, MAE, MBE (pp) and ICC(2,1) [95% CI]."""
    rmse, mae, mbe = errors_pp(y, x)
    r, lo, hi = icc21_ci(y, x)
    return {"n": len(y), "RMSE": round(rmse, 2), "MAE": round(mae, 2), "MBE": round(mbe, 2),
            "ICC(2,1)": round(r, 3), "95% CI": f"[{lo:.3f}, {hi:.3f}]"}
