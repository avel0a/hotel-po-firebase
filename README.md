# Hotel PO & Store Inventory System (`v3.23.4`)

A role-based enterprise **Purchase Order, Store Requisition, Inventory Control & Executive Reporting** platform built with **Firebase Authentication**, **Cloud Firestore**, **Tailwind CSS**, **jsPDF**, and **Capacitor Android**, designed for hotel operations across departments, purchasing, warehouse/storekeeping, finance, and general management.

**Live Production URL:** [https://purchase-70a3f.web.app](https://purchase-70a3f.web.app)

---

## Core Architecture & Modules

* **Dual-Flow Approval & Fulfillment Engine:**
  * **Flow A — Store Requisitions (Internal Stock Issue):** Department requests items stocked in the Central Store -> **Finance Manager** or **General Manager** approves (with per-item approve/reject pin-out) -> **Storekeeper** issues physically -> atomic decrement of store stock & immutable `OUT` movement ledger entry.
  * **Flow B — Purchase Orders (External Vendor Procurement):** Staff/Storekeeper requests external purchase -> **General Manager** approves (including unknown-price estimate items & per-item rejection) -> **Purchasing Officer** assigns single or multi-vendor suppliers per line item, enters vendor prices/VAT/discounts (and optional cash-shortage partial quantities) -> **Storekeeper** receives into inventory (`IN` movement + Weighted Average Cost update + official GRN PDF) or performs **Direct Department Issue** on arrival without a second requisition.
* **Cash-Shortage / Partial Purchase Consent Workflow (`Qty Consent Pending`):** When cash constraints or supplier shortages only allow purchasing part of an approved PO (e.g., 5 of 10 Pen), Purchasing enters the actual `Order Qty` and shortage reason. The system asks the **Requesting Department** for permission (**Accept Reduced Qty**, **Hold for Full Qty**, or **Cancel**) and alerts the **General Manager** & **Finance Manager** immediately.
* **PO Price Amendments & Unquoted Items:** Unknown-price requests (`"I don't know price"`) and supplier quote hikes exceeding configurable tolerance (`priceAmendmentTolerancePct`, default 5%) or causing a department monthly budget overrun automatically escalate through `Amendment Pending` for GM sign-off.
* **Expanded Units & Package Conversions:** Supports `Pcs` (labeled `Pcs (Pis)`), `Each`, `Kg`, `Gram`, `Liter`, `ml`, `Box`, `Pack`, `Carton`, `Bag`, `Bottle`, `Can`, `Roll`, `Set`, `Pair`, `Dozen`, `Sack`, `Tray`, plus custom unit entry and automatic package/metric price & stock scaling (`Gram <-> Kg`, `ml <-> Liter`, `Dozen = 12`).
* **Executive Detailed Reports & Exports:** Multi-filter analytics (`From/To Date`, `Status`, `Requester`, `Flow Type`, `Department`, `Vendor`, text search), live KPI summary cards, monthly Period breakdown, Department & pro-rated Vendor Spend tables, actionable ledger rows (`View`, `PO PDF`, `GRN PDF`), Landscape **A4 PDF** export, and **UTF-8 Formula-Safe CSV** export.
* **Accessible Responsive GUI & Native Android APK:** Collapsible sticky desktop navigation sidebar (`>= 1024px`), accessible slide-over drawer (`< 1024px` with top-left menu trigger on tablets and bottom-right **More** trigger on phones `< 768px`), FAB cleared cleanly from pagination controls, `Escape` closing, keyboard focus indicators, `44px+` tap targets, light/dark modes, mobile quick-action dock, branded Hotel PO icon set, offline-resilient App Shell Service Worker (`public/sw.js`), and Capacitor Android APK (`Hotel-PO-System-v3.23.4.apk`, optional `android/key.properties` release signing + `android/key.properties.example`) with native `AndroidFileBridge` downloads.
* **Tier 3 Smart Approvals, Analytics, QR Verification & Localization (`v3.23.0`):** Adds optional **2-Stage Tiered Approval Limits** (`approvalTier1Max`, routes high-value POs/WOs to **`MD Approval Pending`** for Admin/MD sign-off); **Vendor Performance Scorecard & Lead-Time Analytics** (`0–100` score on Vendors & Reports: On-Time %, Defect/Return %, Price Variance %, Avg Lead Days); **Scannable QR Codes** (`qrcode-generator@1.4.4` with pinned SHA-384 SRI) on all 9 printed PDF vouchers plus A4 printable **Store Shelf QR Labels**; and **Ethiopian Calendar (`E.C.`)** date display + **`EN | አማ`** Amharic UI toggle.
* **Tier 2 Store, Kitchen & F&B Control (`v3.22.0`):** Adds **Expiry Dates & Batch / FEFO Tracking** inside Receive Goods with a 30-day **Expiring Soon** banner on Dashboard & Inventory; **Department Return-to-Store Slip (`RSN`)** with atomic `IN` returns, budget spend credit, and `RSN` PDF; **Spoilage / Waste / Staff-Meal Log** (`Expired`, `Broken`, `Spillage`, `Pest`, `Staff Meal`, `Damage`, optional Cloudinary photo) with bounded date-range summary; and **Multi-Store / Sub-Store Transfers (`STV`)** across editable `storeLocations`, `stockByLocation` maps, `store_transfers` collection, and printable `STV` PDFs.
* **Tier 1 Financial & Governance Suite (`v3.21.0`):** Adds configurable **Withholding Tax (WHT %)** on pre-VAT supplier invoices across Place Order, AP Payments (`netPayable = gross - RTV - WHT`), PO/WO PDFs, and CSV export; **3-Quote Vendor Comparison (RFQ Sheet)** modal, threshold warning badges on Approvals (`rfqThresholdAmount`), and printable Bid Comparison PDF; **Asset Maintenance History & Lifetime Cost Ledger** on `Services & Assets` rows; and an immutable append-only **`audit_logs`** collection (included in backups) with a date-range bounded **Audit Trail** viewer in Settings.
* **Service Categories & Items Catalog (`Services & Assets`, `v3.20.0`):** Dedicated sidebar section to **add, rename/edit, and delete Service Categories** (`settings/service_categories`) and **Service Catalog items/contracts** (`service_catalog`, included in encrypted backups) with default linked Vendor, Billing Cycle (`One-Time`/`Monthly`/`Quarterly`/`Semi-Annual`/`Annual`), Payment Terms, Estimated Fee, Asset/Plate/Account #, Next Renewal Date, Meter, and **Inclusions / Scope**. Includes a **Quick-Pick dropdown** inside **New Request → Service / Maintenance**, 1-click **Request** prefill, and `manage_services` permission (**32 enforced permissions**).
* **Flow C — Service & Maintenance Work Orders (`v3.19.0`):** Dedicated non-stock workflow (`requestType: 'Service Order'`, sequential `WO-YYYY-NNNN` / `JCC-YYYY-NNNN`) for **TV maintenance, printer service, DSTV subscriptions, elevator/lift AMC, car service, HVAC/plumbing, and generator contracts**. Never modifies Store `inventory` or `stock_movements`; reuses GM approval, vendor assignment, credit alerts, AP payment tracking, attachments, budgets, and Reports; closes via **Job Completion Certificate (JCC)** modal & PDF; and adds a live **Upcoming Service & Subscription Renewals** banner (overdue + next 30 days) with 1-click **Renew**. Expands RBAC to **31 enforced permissions** with `complete_service_orders`.
* **5 Official Branded PDF Vouchers (`SRV`, `SIV`, `PR`, `PO`, `GRN`) (`v3.18.0`):** Splits printable PDFs into 5 distinct audit-ready vouchers using sequential document codes (`SRV-YYYY-NNNN`, `SIV-YYYY-NNNN`, `PR-YYYY-NNNN`, `PO-YYYY-NNNN`, `GRN-YYYY-NNNN`), `Item Code`, `Specification`, `Purpose`, `Delivery Terms`, `Receiving Store`, proportional GRN `Subtotal / Discount / VAT / Grand Total`, pinned-out rejected items, hybrid digital-plus-ink 4/5-column signature blocks, optional uploaded hotel logo (offline PNG), Unicode/Amharic subtitle rendering via high-DPI canvas, and selectable voucher color theme (**Classic Navy & Gold** or **Emerald Green & Gold / Momona Style**) in Settings.
* **Store Restock Budget Isolation & 30 Classified Permissions (`v3.17.0`):** Isolates Central Store Restock POs (`isRestockOrder: true`, `forDepartmentUse: false`, or `department: 'Store'`) from operating department budgets by default (`budgetExcludeStoreRestock: true`, toggleable in Settings) and saves `requestedByDepartment` for audit so departments are never double-charged before requisitioning from Store. Expands RBAC to **30 fully enforced permissions** across **6 categories** and **5 privilege tiers** (`Basic`, `Operational`, `Supervisory`, `Executive`, `Critical`) with 7 newly separated capabilities (`submit_on_behalf_dept`, `upload_attachments`, `view_all_low_stock`, `manage_rtv`, `archive_requests`, `manage_departments`, `manage_roles_permissions`), upgraded sticky matrix UI, live role counts, level filter pills, static Tailwind icons, and `UI + DB` / `UI` scope badges.
* **Over-Purchase Approval Loop Fix & Direct Order (`v3.16.2`):** Approving an `Amendment Pending` PO (such as an over-purchase or unit conversion) now promotes each item's approved baseline (`approvedBaseFactor`, clears `overPurchased` / `unitChanged`) and moves quoted POs straight to **`Ordered`** (no bounce back to **Place Order**, no repeat over-purchase prompt), while preserving `originalRequestedQuantity` for audit and rescuing any previously stuck POs automatically.
* **Credit Purchase Badges, Unpaid Credits Banner & Duplicate-Credit Alerts (`v3.16.1`):** Clearly labels deferred payment terms with **`(Credit)`** (`Pay Within 7/15/30 Days (Credit)`, `Monthly Credit (End of Month)`, `Bank Transfer on Invoice (Credit)`) and tags credit POs with prominent **`CREDIT`** / **`CREDIT • UNPAID`** / **`CREDIT • OVERDUE`** badges across **Orders**, **Approvals**, **Details**, **Reports**, **Vendors**, **PO PDF**, and **GRN PDF**. Combines a bounded live listener (`paymentStatus in ['Unpaid', 'Partially Paid']`) with a one-time pre-`v3.16.0` backfill query (`paymentTerms in CREDIT_PAYMENT_TERMS_QUERY`, `limit 100`) so older unpaid credit POs also appear in the **Unpaid Credits Banner** on **Dashboard** & **Orders**, **`Unpaid Credits Only`** filters, the always-helpful warning box inside **Place Purchase Order**, the confirmation prompt before placing another unpaid credit PO, and instant **GM & Finance** alerts.
* **Partial Item Selection — Mark Items "Not Bought" (`v3.15.2`):** When only some approved items are purchased (e.g., 2 of 5 items bought), Purchasing simply unchecks the unbought rows in **Place Purchase Order** (no need to zero out prices). Unbought rows preserve their reference prices for **Hold (Full Qty)**, contribute `0` to the order total, skip vendor/conversion validation, route through **Department Consent (`Qty Consent Pending`)** with clear **`Not Bought`** badges, and show as dimmed/skipped in **Receive Goods**, **Approvals**, **Details**, **Reports**, **PO PDF**, **GRN PDF**, and **CSV**.
* **Flexible PO Purchase Units, Selectable Conversion Measure & Over-Purchase Routing (`v3.15.1`):** In **Place Purchase Order**, Purchasing can switch the supplier's purchase unit (e.g., approved `10 Liter` bought as `1 Box` or `12 Pcs`), pick any measurement unit on the conversion row below (`Kg`, `Gram`, `Liter`, `ml`, `Pcs`, `Box`, or custom — e.g., `1 Pcs = 500 Gram → 0.5 Kg` automatically converted via `resolveFactorToBaseUnit`), and even over-purchase when vendors only sell in full boxes/packs. Equivalent base stock & unit cost flow straight into **Receive Goods / Store inventory**, while any over-purchase routes cleanly to **General Manager → Approvals (`Amendment Pending`)** with unit-change and over-purchase highlights.
* **Cloudinary Direct Uploads, Sequential PO#s, Budget Carryover, Auto-Replenish, Archival, EmailJS, SRI & CI (`v3.14.0`):** Direct browser uploads to **Cloudinary** (PDF/JPG/PNG/WebP up to 10 MB via unsigned preset configured in `Settings -> Cloudinary PO Attachments`, separate from Admin-only encrypted backups) plus `https://` link fallback; atomic sequential **`PO-YYYY-NNNN` / `REQ-YYYY-NNNN`** numbering (`counters/requests_<year>`); optional **Monthly Budget Carryover** (`Apply Carryover`); **Auto-Replenishment Draft PO** generator with per-item `reorderQty` and open-PO duplicate protection; **Request Archival** (`Archive`/`Restore`, bulk cutoff batch, `Show Archived` filters); optional Spark-free **EmailJS** alerts + `mailto:` fallback; pinned CDN **SHA-384 SRI** hashes (Font Awesome, Chart.js `4.4.8`, jsPDF, AutoTable); and **GitHub Actions CI** (`.github/workflows/ci.yml` + `npm test`).
* **Accounts Payable, Payment Tracker, Returns to Vendor (RTV) & Attachments (`v3.13.1`):** Shows at-a-glance `Paid` / `Partially Paid` / `Unpaid` / `Overdue` AP badges, balance due notes, and **Payment Status filters** directly inside **My Requests / Orders** and **Executive Reports** plus an AP KPI summary strip (`AP Tracked POs`, `Net Payable`, `Total Paid`, `Balance Due`, `Overdue`) computed in memory with zero extra Firestore reads; tracks due dates from payment terms, partial payment history (`manage_payments`), atomic Store **Returns to Vendor / Credit Notes (RTV)** with OUT movements and Credit Note PDFs, validated `https://` PO attachments, and AP/RTV CSV columns.
* **Budget Spend Rollups & Request Duplicate / Resubmit (`v3.12.0`):** Displays live spend for the current month and saved `spentAmount` rollups (`Sync Year Spend`) for earlier months without scanning full history on login; adds one-click **Duplicate / Resubmit** inside Request Details (re-enforcing live Store unit/price locks and forcing a fresh Required By Date).
* **DB-Enforced Notification Privacy & Hosting Hygiene (`v3.11.1`):** Enforces `visibleTo` audience isolation directly inside `firestore.rules` and composite-indexed `array-contains` queries (`uid:` / `role:`), validates `requests` create schema (`requiredBy` `YYYY-MM-DD`, valid `requestType`, blocks forged workflow fields), and blocks `*.log` files from Firebase Hosting and APK assets.
* **Spark Plan Date-Range Quota Protection (`v3.11.0`):** Every lookup page (**My Requests / Orders**, **Executive Reports**, **Dashboard Custom Range**, **Stock Movement Log**, and **Stock Reconciliation**) prompts for a bounded **From Date – To Date** range (`Today`, `Last 7 Days`, `This Month`, `Last Month`, or custom dates up to 366 days) with server-side Firestore `limit` caps, while startup listeners load only active in-flight queue items (zero startup `stock_movements` sweep).
* **Strict Store Units/Prices, Date Guards & User Self-Cancel (`v3.10.2`):** Locks existing Store items to their stored Unit of Measure (`Kg`, `Liter`, `Pack`, etc.) and locks Department Requisition unit prices directly to Store catalog pricing, restricts Required By Date to today or future dates, ensures users can cancel `Pending` / `Qty Consent Pending` requests cleanly (including from the Details modal), enforces combined Store stock + open-requisition validation, scopes Dashboard Low Stock alerts & notifications per user/department, defaults POs to `15% VAT Included`, and resets User Dashboard stats monthly on the 1st.
* **Plain-English Payment Terms & Multi-Level RBAC Settings:** Plain-language supplier payment options (`Cash on Delivery`, `Advance Payment`, `50% Advance / 50% on Delivery`, `Pay Within 7/15/30 Days`, `Monthly Credit (End of Month)`, `Bank Transfer on Invoice`, `Petty Cash Reimbursement` — with automatic legacy conversion) and a **6-category, 32-permission, 5-level** Settings Permissions Control matrix enforced in both UI and `firestore.rules`.
* **Backup & Disaster Recovery:** Client-side **Web Crypto AES-256-GCM + PBKDF2** encrypted full-database `.json` backup/restore across 8 collections (`users`, `requests`, `inventory`, `stock_movements`, `budgets`, `departments`, `vendors`, `settings`), with optional encrypted Cloudinary upload.

---

## Roles & Permissions

| Role | Default Responsibilities |
| :--- | :--- |
| **User (Department Staff)** | Submit Store Requisitions & Purchase Orders, view own history, cancel `Pending`, approve/decline `Qty Consent Pending` shortage notices on own POs |
| **Purchasing** | Assign single/multi-vendor per item on approved POs, record quotes/VAT/discounts, propose partial qty consent on cash shortages, manage Vendor directory |
| **Storekeeper** (`Store Keeper` alias) | Manage SKUs & stock adjustments, issue approved Store Requisitions, receive Ordered POs (GRN PDF) with optional Direct Dept Handover, view Stock Movements & Reconciliation |
| **Finance Manager** | Approve/reject Store Requisitions (`approve_requisitions`) with item-level pin-out, review budget utilization & executive reports, receive shortage & variance alerts |
| **General Manager** | Approve/reject POs & Requisitions (`approve_requests`, `approve_requisitions`), approve `Amendment Pending` quotes, override `Qty Consent Pending`, configure budgets & branding |
| **System Administrator** | Full access across all 32 classified capabilities including User Management, RBAC Permissions Matrix, Settings, and Encrypted Database Backup / Restore |

---

## Repository Structure

```text
hotel-po-firebase-v2/
├── android/                     # Capacitor Android native project (Gradle / Java / AndroidFileBridge)
├── functions/                   # Firebase Cloud Functions
├── public/
│   ├── css/styles.css           # Hotel Navy/Gold theme, accessible sidebar/drawer & responsive styles
│   ├── icons/                   # Adaptive SVG/PNG app icons & favicons
│   ├── js/
│   │   ├── config.js            # Roles, units, conversion math, amendment/budget/report analytics, bridge helpers
│   │   ├── state.js             # Shared reactive cache & UI pagination state
│   │   ├── firebase.js          # Firebase app initialization & Firestore persistence setup
│   │   ├── backup.js            # AES-256-GCM + PBKDF2 export/import & Cloudinary safety checks
│   │   ├── ui.js                # Navigation, role visibility, modals, reports, approvals & store views
│   │   ├── actions.js           # Atomic transactions (approve, short-qty consent, order, receive, issue, PDF/CSV)
│   │   ├── auth.js              # Auth lifecycle & real-time Firestore listeners
│   │   └── app.js               # Event delegation, sidebar a11y/keyboard controls & Android back hook
│   ├── icon.svg / favicon.ico / manifest.json
│   └── index.html               # Single-page responsive HTML shell
├── releases/                    # Built & signed release APKs
├── tests/
│   └── verify.mjs               # Offline unit tests, AST/import checks, crypto & rules assertions
├── firebase.json                # Hosting & Firestore rules config
├── firestore.rules              # Role-aware RBAC, immutable stock ledger & creator isolation rules
├── firestore.indexes.json       # Composite Firestore query indexes
├── DOCUMENTATION.md             # Technical architecture & Firestore schema manual
└── HANDOVER.md                  # Administrator operational handover & runbook
```

---

## Quick Verification, Deployment & Android Build

### 1. Run Verification Suite
```powershell
node --experimental-vm-modules tests/verify.mjs
```

### 2. Run Firestore Emulator Rules Matrix (Requires JDK 21)
```powershell
$env:JAVA_HOME = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.12.8-hotspot'
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
firebase emulators:exec --only firestore --project purchase-70a3f "node <your-emulator-test.mjs>"
```

### 3. Deploy Hosting & Firestore Security Rules (Windows PowerShell)
```powershell
firebase deploy --only "hosting,firestore:rules"
```

### 4. Build Signed Android APK
```powershell
npx cap sync android
cd android
.\gradlew.bat assembleRelease
```

---

*Built for **Hotel Procurement & Store Operations** — v3.23.4 (Dec 2026)*
