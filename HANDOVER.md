# Hotel Purchase Order & Inventory System — Handover Document (`v3.20.0`)

**Project Name:** Hotel PO System  
**Firebase Project ID:** `purchase-70a3f`  
**Live Production URL:** [https://purchase-70a3f.web.app](https://purchase-70a3f.web.app)  
**Latest Release Version:** `v3.20.0` (Web + Android APK `Hotel-PO-System-v3.20.0.apk`)

---

## 1. Executive Summary & Architectural Overview

The **Hotel PO System** digitalizes internal **Store Requisitions**, external **Purchase Orders**, **Inventory & Stock Audits**, **Vendor Management**, **Department Budgeting**, and **Executive Procurement Reporting** with strict separation of duties and full server-side security via Firestore Rules.

### Dual-Workflow Summary
1. **Flow A — Department Store Requisition (`Requisition`):**
   * *Path:* Dept Staff submits -> **Finance Manager / GM** approves (can pin out individual items) -> **Storekeeper** issues from Store (`Partially Issued` / `Issued`, decreasing inventory stock & recording `OUT` movement).
2. **Flow B — External Purchase Order (`Purchase Order`):**
   * *Path:* Dept Staff or Storekeeper submits (optionally flagging *"I don't know price"* or direct departmental handover) -> **General Manager** approves (can pin out individual items) -> **Purchasing** assigns one or multiple vendors per line item, quotes prices/VAT/discounts -> **Storekeeper** receives delivery into inventory (`IN` movement + GRN PDF) and can immediately **Direct Issue** departmental orders without a second request.
3. **Exception Paths Built Into Flow B:**
   * **Cash Shortage / Partial Qty Consent (`Qty Consent Pending`):** When Purchasing can only purchase fewer units than approved (e.g., 5 of 10 due to cash shortage), entering reduced `Order Qty` + reason sends a permission request to the **Requesting Department** (Accept Reduced Qty / Hold for Full Qty / Cancel) and alerts **GM & Finance Manager**.
   * **Price Amendments (`Amendment Pending`):** First-time quotes on unpriced POs, price increases exceeding tolerance (`priceAmendmentTolerancePct`, default 5%), or budget-overrun quotes pause for **General Manager** sign-off before ordering.

---

## 2. User Roles & Operational Ownership

1. **User (Department Staff):** Creates requisitions/purchase orders in their department, cancels own `Pending` requests, and approves or declines `Qty Consent Pending` partial purchase notices on their POs.
2. **Purchasing:** Assigns approved POs to one or multiple vendors per line item, inputs final quotes/VAT/discounts, submits shortage consent proposals when cash/stock restricts quantity, and maintains the Vendor Directory.
3. **Storekeeper:** Issues approved Store Requisitions, receives vendor PO deliveries into stock (updating Weighted Average Cost and generating GRNs), directly hands over department PO items on receipt, reconciles stock variances, and conducts physical stocktakes.
4. **Finance Manager:** Reviews and approves/rejects internal Store Requisitions (including item-level pin-outs), audits reports/budgets, and receives shortage & invoice price-variance notifications.
5. **General Manager:** Approves Purchase Orders (and Store Requisitions), approves/rejects `Amendment Pending` quotes, oversees `Qty Consent Pending` escalations, sets budgets, and manages hotel settings.
6. **System Administrator:** Full system oversight including staff provisioning (`User Management`), dynamic permission assignment (`Settings & Roles`), and **AES-256-GCM encrypted backup/restore**.

---

## 3. Daily Operational Highlights (`v3.20.0`)

### Accessible Collapsible Navigation
* Desktop screens (`>= 1024px`) keep the navy hotel sidebar docked on the left with a Collapse/Expand icon-rail toggle (`<` button in the sidebar header).
* Phones and tablets (`< 1024px`) open the slide-over navigation drawer via the header menu button or bottom **More** button, with a clickable dimmed backdrop and `Escape` key support.

### Expanded Units & Multi-Vendor Ordering
* Units include `Pcs (Pis)`, `Each`, `Kg`, `Gram`, `Liter`, `ml`, `Box`, `Pack`, `Carton`, `Bag`, `Bottle`, `Can`, `Roll`, `Set`, `Pair`, `Dozen`, `Sack`, `Tray`, plus custom unit text and automatic conversion scaling (`Gram` <-> `Kg`, `ml` <-> `Liter`, `Dozen = 12`).
* Purchasing can assign a Default Vendor or pick distinct Directory/Custom vendors per item row inside **Place Order**.

### Executive Reports, PDFs & Excel/CSV Exports
* Filter by Date range, Status (including `Qty Consent Pending`, `Amendment Pending`, `Cancelled`), Requester, Flow Type (`PO` / `Store`), Department, Vendor, and free-text Search.
* Review top KPI cards, Monthly Period breakdown, Department Spend & pro-rated Vendor Spend tables, and itemized Ledger rows with direct `View`, `PO PDF`, and `GRN PDF` buttons.
* Export **Landscape A4 Detailed PDFs** and **Formula-Safe Excel CSVs**.

### Offline & Cloud Encrypted Backups
* Administrators open **Settings & Roles -> System Backup & Recovery** to download password-protected **AES-256-GCM encrypted `.json`** full database snapshots or optionally push encrypted backups to Cloudinary (unencrypted cloud uploads are blocked by policy in `backup.js`).

### Android APK Mobile Bridge
* Official signed APK: `releases/Hotel-PO-System-v3.20.0.apk` (`versionCode 32000`).
* Supports permanent release signing via gitignored `android/key.properties` (`android/key.properties.example` included).
* Uses `window.AndroidFileBridge` in `config.js` (`saveBlobFile`, `saveJsPdfDocument`) so PDFs (POs, GRNs, Reports), CSVs, and encrypted JSON backups save directly via Android Downloads/Files.

### Plain-English Payment Terms & Multi-Level RBAC Settings (`v3.9.0`)
* Supplier & PO Payment Terms use clear hotel options (`Cash on Delivery`, `Advance Payment`, `50% Advance / 50% on Delivery`, `Pay Within 7/15/30 Days`, `Monthly Credit (End of Month)`, `Bank Transfer on Invoice`, `Petty Cash Reimbursement`) without `Net X` jargon, while normalizing legacy records seamlessly.
* **Settings & Roles -> Role & Classified Permissions Control** organizes **32 granular permissions** across **6 operational domains** and **5 privilege tiers** (`Basic`, `Operational`, `Supervisory`, `Executive`, `Critical`) with category descriptions, risk-level filter pills, sticky headers/column, live role counts, search, `UI + DB` / `UI` scope badges, and per-category toggle controls.

---

## 4. Security, Testing & Deployment Checklist

* **Firestore Security Rules (`firestore.rules`):** Enforces active account verification, creator ownership on `Pending` cancellation and `Qty Consent Pending` responses, Finance Manager / GM segregation on requisitions vs POs, Purchasing isolation on `Ordered` / `Amendment Pending` / `Qty Consent Pending`, granular Store permissions (`issue_store_stock`, `receive_po_goods`, `adjust_inventory_stock`, `delete_inventory_items`) across `inventory`, append-only `stock_movements`, and `requests`, plus Admin restriction on `settings/backup`.
* **Automated Pre-Deploy Checks:**
  ```powershell
  node --experimental-vm-modules tests/verify.mjs
  ```
* **Deploy to Production:**
  ```powershell
  firebase deploy --only "hosting,firestore:rules"
  ```
* **Android APK Release Build:**
  ```powershell
  npx cap sync android
  cd android
  .\gradlew.bat assembleRelease
  ```

---

### Service Categories & Items Catalog (`Services & Assets`, `v3.20.0`)
* **Open `Services & Assets` in the left menu** (under Operations, right below **Vendors & Suppliers**) or click **Manage Categories & Service Items** inside **New Request → Service / Maintenance**.
* **Service Categories:** Add, rename (auto-updates linked catalog items), or delete categories (`TV`, `Printer`, `DSTV`, `Lift`, `Car`, etc.).
* **Service Catalog Items:** Add, edit, or delete reusable items/contracts with **Default Vendor**, **Billing Cycle** (`One-Time`/`Monthly`/`Quarterly`/`Semi-Annual`/`Annual`), **Default Payment Terms**, **Estimated Fee** (`0` = Quote TBD), **Asset/Plate/Account #**, **Next Renewal Date**, **Meter**, and **Inclusions / Covered Scope**.
* **1-Click Prefill:** Click **Request** on any saved item (or pick it from the **Saved Service Item** dropdown on **New Request**) to auto-fill category, asset, vendor, inclusions, fee, and unit into a Work Order.

### Flow C — Service & Maintenance Work Orders (`v3.19.0`)
* **Non-Stock Service Workflow:** Staff choose **Service / Maintenance** on **New Request** for TV maintenance, printer service, DSTV subscriptions, elevator/lift AMC, car service, HVAC/plumbing, or generator contracts. Requests get sequential **`WO-YYYY-NNNN`** codes, never check or change Store inventory, and route to **GM → Purchasing → Provider**.
* **Job Completion Certificate (JCC):** Once work is done, the requester or any `complete_service_orders` holder clicks **Complete / JCC**, records technician, work performed, final invoice, warranty, and optional next service/renewal date, prints the **`JCC-YYYY-NNNN` PDF**, and tracks payment inside **Accounts Payable**.
* **Upcoming Renewals Banner:** **Dashboard** and **Orders** highlight overdue or upcoming (next 30 days) DSTV, Lift, Car, Printer, and TV renewals with a 1-click **Renew** button.

### 5 Official Branded PDF Vouchers (`SRV`, `SIV`, `PR`, `PO`, `GRN`) (`v3.18.0`)
* **Dedicated Vouchers Per Stage:** Inside **Request Details** (and quick **SIV** / **GRN** buttons in **Orders** & **Reports**), staff download the exact official document: **SRV** & **SIV** for Store Requisitions; **PR**, **PO**, & **GRN** for Purchase Orders — linked with sequential codes (`SRV-/SIV-YYYY-NNNN`, `PR-/PO-/GRN-YYYY-NNNN`).
* **Detailed Fields & Signatures:** Adds **Purpose**, per-item **Specification**, **Item Code**, PO **Delivery Terms**, GRN **Receiving Store**, proportional GRN `Subtotal / Discount / VAT / Grand Total`, and 4–5 hybrid digital+ink signature lines.
* **Settings Branding:** Configure **Local / Amharic Subtitle & Stars**, **Default Receiving Store**, **PDF Color Theme** (**Navy & Gold** or **Emerald Green & Gold / Momona Style**), and upload a **Hotel Logo** (offline-safe PNG inside PDFs).

### Store Restock Budget Isolation & 30 Classified Permissions (`v3.17.0`)
* **Central Store Restock vs Department Budgets:** Restock POs (`isRestockOrder: true`, `forDepartmentUse: false`, or `department: 'Store'`) are now normalized to `department: 'Store'` (with `requestedByDepartment` recorded for audit) and excluded from operating department budgets by default (`budgetExcludeStoreRestock: true`, adjustable in **Settings**). Departments are charged when they **requisition from Store** or receive a **Direct Dept PO** (`forDepartmentUse: true`), eliminating accidental budget hits and double-counting.
* **30 Classified, Fully Enforced Permissions:** Separated `submit_on_behalf_dept`, `upload_attachments`, `view_all_low_stock`, `manage_rtv`, `archive_requests`, `manage_departments`, and `manage_roles_permissions` into dedicated controls across UI, `actions.js`, and `firestore.rules`, backed by an upgraded matrix with static color icons, risk-level filter pills, sticky headers/column, live `X/Y` counters, and `UI + DB` / `UI` scope badges. *(Admins should click **Save Permissions** once in **Settings** after upgrade to persist the 30-permission matrix explicitly in Firestore.)*

### Over-Purchase Approval Loop Fix & Direct Order (`v3.16.2`)
* When GM clicks **Approve & Place Order** on an `Amendment Pending` (over-purchase / quote) PO that already has vendor & delivery date, it promotes the new approved baseline, clears the over-purchase flag, and moves straight to **`Ordered`** so Storekeeper can receive it without bouncing back to **Place Order**. Any older stuck POs already in `Approved` with `amendmentApprovedAt` set also break out of the loop automatically.

### Credit Purchase Visibility & Unpaid Credit Alerts (`v3.16.1`)
* Credit options in **Payment Terms** are explicitly labeled `(Credit)` (`Pay Within 7/15/30 Days (Credit)`, `Monthly Credit (End of Month)`, `Bank Transfer on Invoice (Credit)`), and credit POs show **`CREDIT`** / **`CREDIT • UNPAID`** / **`CREDIT • OVERDUE`** badges across **Orders**, **Approvals**, **Details**, **Reports**, **Vendors**, **PO PDF**, and **GRN PDF**.
* **Dashboard** and **Orders** show a live **Unpaid Credits Banner** (including older pre-`v3.16.0` credit POs without `paymentStatus` via one-time backfill) with clickable chips that jump straight into **Details → Record Payment**.
* Inside **Place Purchase Order**, the warning box under **Payment Terms** flags any existing unpaid credit POs immediately (same vendor highlighted first in red, plus hotel-wide unpaid credits), asks for confirmation before placing another unpaid credit PO, and notifies **GM & Finance** immediately.

### Partial Item Selection — Mark Items "Not Bought" (`v3.15.2`)
* In **Place Purchase Order**, every approved line now has a **Buy** checkbox (checked by default). If only 2 of 5 items were purchased, uncheck the other 3 items and enter the shortage reason — **no need to set their price to 0**. Reference prices stay preserved if the department clicks **Hold (Full Qty)**, while unbought items show clearly as **`Not Bought`** and are skipped in **Receive Goods**, **PO PDF**, **GRN PDF**, **Reports**, and **CSV**.

### Flexible PO Purchase Units, Selectable Conversion Measure & Over-Purchase (`v3.15.1`)
* When placing an approved PO (e.g., `10 Liter` approved), Purchasing can switch the purchase unit to `Box`, `Pcs`, `Carton`, `Pack`, or a custom unit, select **any** measurement unit on the conversion row below (`Kg`, `Gram`, `Liter`, `ml`, `Pcs`, `Box`, or custom — e.g., `1 Pcs = 500 Gram` automatically converts to `0.5 Kg` in Store inventory), and order more than approved if vendors only sell whole packs/boxes. Exact matches keep moving smoothly into Store inventory (`+12 Liter` / weighted cost per `Liter`); over-purchases route automatically to **GM → Approvals (`Amendment Pending`)** before final ordering.

### Cloudinary Attachments, PO Numbering, Carryover, Auto-Replenish, Archival, EmailJS, SRI & CI (`v3.14.0`)
* **Cloudinary Direct Uploads:** Configure unsigned preset under `Settings -> Cloudinary PO Attachments` (`settings/attachments`, separate from Admin-only encrypted backups). Restrict preset to `pdf,jpg,jpeg,png,webp` (max 10 MB).
* **Sequential PO/REQ Numbers:** Atomic `PO-YYYY-NNNN` and `REQ-YYYY-NNNN` generated via monotonic `counters/requests_<year>` rules.
* **Budget Carryover & Auto-Replenishment:** Optional monthly carryover toggle + **Apply Carryover** button; **Auto-Replenishment Draft PO** skips items already covered by open POs and always requires GM approval.
* **Archival, EmailJS, SRI & CI:** Archive closed requests individually or in bounded batches (`Show Archived` toggles); optional EmailJS free-tier alerts + `mailto:` button; pinned SHA-384 SRI hashes on static CDNs; GitHub Actions CI running `node --check` + `npm test`.

### AP Payments, Payment Tracker, Returns to Vendor (RTV) & Attachments (`v3.13.1`)
* **At-a-Glance AP Tracking (Zero Extra Firestore Reads):** `Paid` / `Partially Paid` / `Unpaid` / `Overdue` badges and Balance Due notes display right inside **Orders** and **Reports** rows, paired with **Payment Status filters** (`#my-requests-payment-filter`, `#report-payment-filter`) and the **Accounts Payable Summary Strip** (`#report-ap-summary`: Tracked POs, Net Payable, Total Paid, Balance Due, Overdue) computed in memory from the loaded date range.
* **Accounts Payable (`manage_payments`):** Record partial/full supplier payments with receipt/bank ref, auto-computed invoice due dates from payment terms, overdue alerts, and balance tracking deducted by RTV credit notes.
* **Returns to Vendor / Credit Notes (RTV):** Atomic Store return transactions decrement stock, write immutable `OUT` movements, deduct credit value from Net Payable, and export branded Credit Note PDFs.
* **Secure Attachments:** Attach `https://` invoices, delivery notes, vendor quotes, and payment receipts inside Request Details (XSS-safe validation in JS).
* **CSV Fix & AP Columns:** Fixed vendor object serialization in CSV exports and added `Credit Notes (RTV)`, `Net Payable`, `Paid Amount`, `Balance Due`, `Payment Status`, and `Payment Due Date`.

### Budget Rollups, Clone / Resubmit & Offline App Shell (`v3.12.0`)
* **Spark-Accurate Budgets:** Current month uses live spend; earlier months show persisted `spentAmount` (`Saved`) or `Not Synced` until Finance/GM clicks **Sync Year Spend** (bounded per budgeted month).
* **Duplicate / Resubmit:** One-click button inside Request Details clones items into `#new-request`, re-applying live Store unit/price locks and forcing a fresh Required By Date.
* **Offline-Resilient PWA Shell (`public/sw.js`):** Network-first for HTML/JS/CSS with local cache fallback and strict bypass for Firebase Auth/Firestore APIs.

### Security & Hosting Hygiene (`v3.11.1`)
* Removed stray `public/*.log` files and added `**/*.log` / `*.log` to `firebase.json` `hosting.ignore`.
* Enforced database-level `notifications` privacy using `visibleTo` (`uid:<id>` / `role:<normRole>`) in `firestore.rules`, composite index `(visibleTo CONTAINS, createdAt DESC)`, and scoped client `array-contains` listeners.
* Tightened `requests` `create` rules (`requestType`, `department`, `requiredBy` `YYYY-MM-DD`, blocked forged approval/order/receipt fields) and removed unused helper functions in `firestore.rules`.

### Spark Plan Date-Range Quota Protection (`v3.11.0`)
* **Bounded Startup Listeners:** Manager/Store/Purchasing login subscribes only to active in-flight requests (`ACTIVE_WORKFLOW_STATUSES`, limit 150) + one-time current-month summary (limit 150), normal users load their latest 40 requests via `(createdBy, createdAt)`, notifications cap at 20, and `stock_movements` no longer auto-loads 500 records on login.
* **Date-Range Prompt on Every Lookup View:** Opening **Requisitions & Purchase Orders**, **Executive Reports**, **Stock Movement Log**, **Stock Reconciliation**, or switching Dashboard to **Date Range** prompts for `From Date` – `To Date` (with 1-click `Today`, `Last 7 Days`, `This Month`, `Last Month` buttons) before querying Firestore.

### Strict Units, Prices, Date Locks & User Self-Cancel (`v3.10.2`)
* **Unit, Price & Date Locking:** Existing Store items lock to their tracked Store unit (`Kg`, `Liter`, `Pack`, `Each`, etc.), Department Requisitions lock unit prices (`readOnly` UI + authoritative `liveInvById` lookup on submit) to the Store catalog price while keeping POs editable, and Required By Date accepts only today or future dates (`min` datepicker + validation on submit).
* **Reliable User Request Cancellation:** Pending request cancellations send only allowed Firestore keys (`status`, `cancelledAt`, `cancelledBy`), `firestore.rules` permits requester cancellation cleanly, and `#confirm-modal` renders above `#request-details-modal` (`z-[65]`).
* **Inclusive 15% VAT Toggle:** Unmarked by default on POs (= item prices **include 15% VAT** without adding extra 15% on top); marking the checkbox adds `+15% VAT` on top.
* **Department Privacy & Monthly Dashboard Reset:** Notifications stay strictly scoped to their target user/role (zero `'All'` leak); normal users see only their own department's Low Stock count/modal and a Dashboard that resets automatically on the 1st of every month.

*Handover document updated to v3.20.0 for Abel Amare — Hotel PO System (`purchase-70a3f`).*
