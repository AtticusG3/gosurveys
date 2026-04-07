# GoSurveys Math Reference

This document captures the implemented math used by trajectory computation, projection, and closed-loop evaluation in this repository.

It is implementation-first: formulas here match code in `survey/`, `apps/wellbore-survey-tauri/src/compute/`, and `closedloop/`.

## 1) Coordinate Frames, Angles, and Units

- NED convention:
  - `x`: North
  - `y`: East
  - `z`: Down (TVD-positive direction)
- Angles are radians internally, with degree inputs/outputs at boundaries.
- Conversion:
  - `degToRad(v) = v * pi / 180`
  - `radToDeg(v) = v * 180 / pi`
- Magnetic conversion:
  - `1 Gauss = 100000 nT`

## 2) Direction Vector and Tangent Projection

From inclination `I` and azimuth `A` (radians), unit tangent in NED:

- `Tn = sin(I) * cos(A)`
- `Te = sin(I) * sin(A)`
- `Td = cos(I)`

Straight tangent advance by `DeltaMD`:

- `DeltaTVD = DeltaMD * cos(I)`
- `DeltaNS = DeltaMD * sin(I) * cos(A)`
- `DeltaEW = DeltaMD * sin(I) * sin(A)`

## 3) Minimum Curvature (Core Survey Chain)

Implemented in `survey/minimum_curvature.go`.

### 3.1 Dogleg angle

Between stations `(I1, A1)` and `(I2, A2)`:

- `dI = (I2 - I1)/2`
- `dA = (A2 - A1)/2`
- `s = sin(dI)^2 + sin(I1) * sin(I2) * sin(dA)^2`
- `beta = 2 * asin(sqrt(clamp(s, 0, 1)))`

Equivalent spherical-dot form (used for DLS stability):

- `cos(beta) = cos(I1) * cos(I2) + sin(I1) * sin(I2) * cos(A2 - A1)`
- `betaAlt = acos(clamp(cos(beta), -1, 1))`

### 3.2 Ratio factor

- `RF = (2 / beta) * tan(beta / 2)`
- For `beta < 0.02 rad`, Taylor expansion:
  - `RF ~= 1 + beta^2 / 12 + beta^4 / 120`

### 3.3 Spatial increments

For `DeltaMD = MD2 - MD1`:

- `DeltaTVD = (DeltaMD/2) * RF * (cos(I1) + cos(I2))`
- `DeltaNS = (DeltaMD/2) * RF * (sin(I1)cos(A1) + sin(I2)cos(A2))`
- `DeltaEW = (DeltaMD/2) * RF * (sin(I1)sin(A1) + sin(I2)sin(A2))`

### 3.4 Dogleg severity

- `DLS_rad_per_m = betaAlt / DeltaMD`
- `DLS_deg_per_30m = radToDeg(betaAlt) * (30 / DeltaMD)`

## 4) Chain Recalculation and Geometry Helpers

Implemented in `survey/chain.go`, `survey/geometry.go`, `survey/plan_miss.go`.

- Closure azimuth:
  - `aziClosure = wrap0to2pi(atan2(EW, NS))`
- Vertical section increment for section azimuth `VSA`:
  - `DeltaVSec = DeltaNS * cos(VSA) + DeltaEW * sin(VSA)`
- Crossline offset:
  - `HOffset = -NS * sin(VSA) + EW * cos(VSA)`
- Total horizontal length update:
  - `THL_next = THL_prev + hypot(DeltaNS, DeltaEW)`

Plan miss in VS plane using survey-plan deltas `dns, dew`:

- `HD = cos(VSA) * dew - sin(VSA) * dns`
- `VD = surveyTVD - planTVD` (or legacy sign `planTVD - surveyTVD`)
- `Distance = hypot(HD, VD)`
- `Direction = atan2(HD, VD)`

## 5) Toolface and Attitude Formulas

Implemented in `survey/toolface.go`.

- Gravity toolface:
  - `TF = atan2(gy, -gx)`, wrapped to `[0, 2pi)`
- Inclination from gravity:
  - `ghs = gx*cos(TF) - gy*sin(TF)`
  - `Inc = atan2(-ghs, gz)`
- Magnetic azimuth raw:
  - `bhs = bx*cos(TF) - by*sin(TF)`
  - `bhsr = bx*sin(TF) + by*cos(TF)`
  - `bdum = bhs*cos(Inc) + bz*sin(Inc)`
  - `AziMag = atan2(-bhsr, bdum)`, wrapped to `[0, 2pi)`
- Dogleg toolface from upper station:
  - `dA = A2 - A1`
  - `y = sin(I1) * sin(dA)`
  - `x = cos(I1)*sin(I2) - sin(I1)*cos(I2)*cos(dA)`
  - `TF_dogleg = wrap0to2pi(atan2(y, x))`

## 6) Dead Reckoning (Survey Engine)

Implemented in `survey/dead_reckon.go`.

### 6.1 MD step from ROP

- Metric: `DeltaMD = ROP_m_per_hr * DeltaT_sec / 3600`
- Imperial: `DeltaMD = ROP_ft_per_hr * DeltaT_sec / 3600`

### 6.2 DLS-to-dogleg conversion

With course length `CL = 30 m` (metric) or `100 ft` (imperial):

- `beta = degToRad(DLS_deg_per_CL) * (DeltaMD / CL)`

### 6.3 Slide update (constant dogleg + toolface)

- `cos(I2) = cos(I1)cos(beta) - sin(I1)sin(beta)cos(TF)`
- `I2 = acos(clamp(cos(I2), -1, 1))`
- If `sin(I2) > eps`:
  - `sArg = sin(beta) * sin(TF)`
  - `cArg = sin(I1)cos(beta) + cos(I1)sin(beta)cos(TF)`
  - `DeltaA = atan2(sArg, cArg)`
- `A2 = wrap0to2pi(A1 + DeltaA)`

### 6.4 Rotate update (build/turn rates)

Given build and turn rates (deg/CL):

- `DeltaI = degToRad(Build) * (DeltaMD / CL)`
- `DeltaA = degToRad(Turn) * (DeltaMD / CL)`
- `I2 = clamp(I1 + DeltaI, 0, pi)`
- `A2 = wrap0to2pi(A1 + DeltaA)`

Equivalent scalar DLS estimate from build/turn at inclination `I`:

- `DLS_eq = hypot(Build, Turn * sin(I))`

### 6.5 Mode selection by RPM (auto mode)

For thresholds `RPM_low`, `RPM_high`:

- `wRotate = clamp((RPM - RPM_low) / (RPM_high - RPM_low), 0, 1)`
- auto mode chooses rotate if `wRotate >= 0.5`, else slide

### 6.6 Position update

After deriving `(I2, A2)`, position increment is computed by minimum curvature from `(MD1, I1, A1)` to `(MD2, I2, A2)`.

## 7) TS Projection Engine Math (Realtime)

Implemented in `apps/wellbore-survey-tauri/src/compute/`.

### 7.1 Frame construction for slide_3d integration

Given tangent `t` from `(inc, azi)`:

- Gravity high-side vector before normalize:
  - `hg = (-tx*tz, -ty*tz, 1 - tz^2)`
- Fallback high-side from North reference:
  - `c = normalize(t x North)`
  - `hf = normalize(c x t)`
- Blend near vertical:
  - `w = clamp(sin(inc) / sin(2 deg), 0, 1)`
  - `h = normalize(w*hg + (1-w)*hf)`
- Crossline basis:
  - `c = normalize(t x h)`

Toolface direction:

- `dir = normalize(cos(TF)*h + sin(TF)*c)`

### 7.2 Constant-curvature NED integration

Per step `ds` over total `advanceM`:

- `t_next = normalize(t + k * dir * ds)`, where `k` is curvature in rad/m
- position update:
  - `N += t_next.x * ds`
  - `E += t_next.y * ds`
  - `TVD += t_next.z * ds`

Curvature conversion:

- `k = degToRad(curvature_deg_per_30m) / 30`

### 7.3 Trend-over-N slope estimate

Linear least-squares slope `b` for `y` over `x`:

- `b = (n*sum(xy) - sum(x)sum(y)) / (n*sum(x^2) - (sum(x))^2)`

Used for:

- `incProj = incBase + bInc * advanceM`
- `aziProj = wrap360(aziBase + bAzi * advanceM)`

### 7.4 IncNearBit compensation heuristic

In derivation mode `TF_BEND_HEURISTIC`:

- `incNearBitComp = incNearBitRaw - kb * motorBendDeg * cos(TF)`

### 7.5 Slide interval observables

For stable slide run:

- `toolfaceAvg = circular_mean(toolface_samples)`
- `incDelta = median(end_segment_inc) - median(start_segment_inc)`
- `curvatureObserved_deg_per_30m = (incDelta / advanceMD) * 30`

Circular stats:

- mean vector:
  - `xbar = mean(cos(theta_i))`, `ybar = mean(sin(theta_i))`
  - `circularMean = atan2(ybar, xbar)`
- circular std dev:
  - `R = hypot(xbar, ybar)`
  - `circularStdDev = sqrt(max(0, -2*ln(R)))`

## 8) Confidence Score Assembly (TS Projection Methods)

Implemented in `projectionEngine.ts`.

Weighted pre-penalty confidence:

- `raw = 0.3*evidence + 0.2*geometry + 0.15*freshness + 0.2*stability + 0.15*distance`

Penalty application and clamp:

- `total = clamp(raw - sum(penalties), 0, 100)`

Distance component:

- `distance = 100 * max(0, 1 - advanceM / maxProjectionAdvanceM)`

Class mapping:

- `HIGH` if `score >= 80`
- `MEDIUM` if `60 <= score < 80`
- `LOW` if `35 <= score < 60`
- `FALLBACK` otherwise

Method caps:

- Tangent and IncNearBitComp2D are capped at MEDIUM in current implementation.

## 9) QC Math in Data Pipeline

Implemented in `pipeline.ts`.

- Gravity magnitude (milli-g):
  - `gravTotalMg = hypot(gx, gy, gz) * 1000`
- Magnetic magnitude (nT):
  - `magTotalNt = hypot(bx, by, bz) * 100000`
- Dip from vector angle:
  - `dot = (g . b) / (|g||b|)`
  - `dipRad = asin(clamp(dot, -1, 1))`
  - `dipDeg = radToDeg(dipRad)`

Sidetrack divergence probe:

- Direction vectors from `(inc, azi)` use same NED tangent formulas.
- `dogleg = acos(clamp(dot(parentVec, probeVec), -1, 1))`
- `estLateral = mdDelta * sin(dogleg)`

## 10) Closed-Loop Truth Matching and Scoring

Implemented in `closedloop/truth` and `closedloop/scoring`.

### 10.1 Truth matching

- Future-only filter: `truth.timestamp > snapshot.timestamp`
- MD window filter: `abs(truth.MD - projectedMD) <= tolerance`
- If two bracketing stations around `projectedMD` are found:
  - linear interpolation fraction:
    - `f = (projectedMD - md_lo) / (md_hi - md_lo)`
  - interpolated value:
    - `v = v_lo + f * (v_hi - v_lo)`

### 10.2 Per-match errors

- `dTVD = projTVD - truthTVD`
- `dNS = projNS - truthNS`
- `dEW = projEW - truthEW`
- `positional3D = sqrt(dTVD^2 + dNS^2 + dEW^2)`
- `tvdErr = abs(dTVD)`
- `incErr = abs(projInc - truthInc)`
- `aziErr = abs(projAzi - truthAzi)`

### 10.3 Aggregate metrics

- Mean, RMS, max, median, P95 of positional errors
- Mean TVD/inc/azi absolute errors
- Percentiles use linear interpolation on sorted values:
  - `idx = p*(n-1)`, interpolate between floor/ceil neighbors

### 10.4 Tail risk

- Worst decile starts at index `n - floor(n/10)`
- Report:
  - worst-decile mean
  - worst-decile max
  - P99 positional
  - exceed count and percent over threshold (default 15 m)

### 10.5 Composite closed-loop score

Current scoring implementation:

- `weightedErr = 0.4*meanPos + 0.3*p95Pos + 0.3*worstDecileMean`
- `score = clamp(100 - (weightedErr / 20)*100, 0, 100)`

Higher is better in `scoring`.

## 11) Residual and Overlay Corrections (Closed Loop)

### 11.1 Linear residual model (`closedloop/residuals`)

Train on truth matches:

- `meanResidual = mean(truth - projection)` per dimension

Predict correction with gain `g` in `[0, 1]`:

- `correction = g * meanResidual`

Apply additively:

- `projected' = projected + correction`

### 11.2 Overlay gains (`closedloop/adapter`)

Overlay parameters are multiplicative relative adjustments:

- `TVD' = TVD + g_tvd * TVD`
- `NS' = NS + g_ns * NS`
- `EW' = EW + g_ew * EW`
- `Inc' = Inc + g_inc * Inc`
- `Azi' = Azi + g_azi * Azi`

## 12) Optimizer Selection Rule (Closed Loop)

Implemented in `closedloop/optimizer/optimizer.go`.

Search strategies evaluate parameterized overlays and then rank results by `Score.OverallScore`.

Current code sorts ascending and updates grid-search "best" when score is lower. This is inconsistent with scoring and promotion modules, which treat higher score as better. If this is not intentional, optimizer ranking should be inverted.
