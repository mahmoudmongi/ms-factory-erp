---
name: ms-factory-ml-expert
description: Scoped machine-learning guidance for MS Factory ERP predictive analytics. Use for sales/demand/production/financial forecasting, inventory optimization, customer behavior analysis, and financial/inventory anomaly detection. Governs HOW ML may be applied to this Supabase/Postgres ERP without adding a Python backend, new infrastructure, or production ML dependencies.
triggers:
  - ml-expert
  - /ml-expert
  - machine learning
  - predictive analytics
  - forecasting
  - forecast
  - sales forecast
  - demand forecast
  - inventory demand
  - time series
  - anomaly detection
  - anomaly
  - predict
  - scikit-learn
  - xgboost
  - pytorch
  - ml model
---

# MS Factory ERP — ML expert (scoped)

This skill **governs scope**. For ML technique depth (feature engineering, sklearn/XGBoost/PyTorch, evaluation, MLOps), use the `machine-learning-engineer` skill installed alongside this one — but always apply the constraints below first.

## Hard constraints for this project (non-negotiable at this stage)

- **No Python backend, no new infrastructure, no production ML dependencies.** ML work is offline analysis and decision support. Do not add a model-serving service, container, queue, or Python runtime to the ERP.
- **Read-only against data.** ML reads from Supabase via existing read paths or exports. It must never write to `stock_movements`, `journals`, invoices, balances, or any posting table, and must never bypass RLS/RPCs.
- **No secrets in the app.** Never embed `service_role` or any key in `VITE_*`, the browser, or committed files. Use a controlled read-only export or a dedicated read-only credential outside the repo.
- **Human-in-the-loop.** Forecasts and anomaly flags are advisory. They do not auto-post, auto-adjust stock, or auto-settle. Any resulting business action goes through the existing audited RPCs with a human decision.
- **No production data experiments without approval.** Use anonymized/sample data for exploratory work unless the user explicitly approves otherwise. Do not copy real financial/customer data off the environment.
- **Respect the repo.** Follow `AGENTS.md`, `PROJECT_RULES.md`, main-only Git, and the no-branch/no-PR rule. Do not modify application code or migrations for ML unless explicitly asked and approved.

## Safe integration patterns

- Start from a **read-only export**: SQL/CSV/Excel produced from existing tables (`sales_invoices`, `purchase_invoices`, `stock_movements`, `production_orders`, `journals`, `parties`, `products`, `product_variants`, `warehouses`) filtered by branch/organization scope.
- Keep analysis **outside the runtime** (notebooks/scripts run ad hoc). Deliver results as reports or CSV/Excel, not as new app endpoints.
- If, later, a read-only surface is approved, prefer a `security_invoker` Postgres view or a read-only RPC over any new service — and get explicit approval first.
- Never introduce schema, migrations, or RLS changes as part of an ML task.

## ERP use cases (priority order)

1. **Sales forecasting** — forecast invoice/revenue per branch, customer, product, or variant from `sales_invoices` + lines; horizon in days/weeks/months.
2. **Inventory demand prediction** — forecast item demand to inform reorder levels; join `stock_movements` and product/variant dimensions. Do not write reorder levels back automatically.
3. **Production forecasting** — forecast required production from demand and open orders (`production_orders`).
4. **Financial forecasting** — cash/revenue/cost projections from `journals`/invoices; clearly label as estimates.
5. **Customer behavior analysis** — RFM/segmentation/clv-style analysis from invoices and payments; avoid exposing PII in outputs.
6. **Financial and inventory anomaly detection** — flag suspicious patterns: negative or sudden stock swings, unusual price/quantity, unbalanced/odd journals, duplicate-looking invoices, settlement anomalies.

## Method guidance (apply the `machine-learning-engineer` skill for detail)

- **Frame first**: define the business metric and the ML metric; state the horizon and granularity.
- **Leakage-safe splits**: use **time-based** train/validation/test for all forecasting; never random-split time series.
- **Baselines before models**: seasonal naive, moving average, simple regression. Only then XGBoost/LightGBM/sklearn.
- **Evaluation**: MAE/RMSE/MAPE for forecasts (report the baseline comparison); precision/recall/AUC-PR for anomaly detection (class imbalance is normal). Backtest on held-out periods.
- **Anomaly detection**: start with robust statistics (z-score/IQR) and IsolationForest; explain each flag with the contributing feature. Tune for low false positives because operators act on flags.
- **Reproducibility**: record dataset scope/date, feature definitions, model params, and metrics. MLflow/DVC are optional and local-only; do not wire them into CI or the app.
- **PyTorch** only if a clear problem justifies it (e.g., sequence models with enough data). For tabular ERP data, gradient boosting usually wins and is simpler.

## Output contract

Every ML deliverable should state: scope (branch/org/period), data source and filters, target and horizon, features, baseline vs model metrics, assumptions/limitations, and the recommended human action. Never present a forecast as a posted fact.

## Anti-patterns

- Shipping a model endpoint or Python service into the ERP.
- Training on live production data or exporting PII without approval.
- Random train/test splits on time series.
- Auto-adjusting stock, prices, or journals from a model output.
- Reporting accuracy without a baseline or a held-out backtest.
- Adding dependencies, migrations, or schema changes for an ML experiment.
