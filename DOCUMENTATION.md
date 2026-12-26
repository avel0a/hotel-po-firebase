# Hotel Purchase Order & Store Inventory System — Technical Documentation (`v3.23.2`)

**System Name:** Hotel PO & Requisition Management System  
**Production Hosting URL:** [https://purchase-70a3f.web.app](https://purchase-70a3f.web.app)  
**Platform Stack:** Firebase v10.7 (Auth, Cloud Firestore, Hosting, Cloud Functions), Vanilla ES Modules (`?v=3.23.2`), Tailwind CSS, Chart.js, jsPDF + AutoTable, qrcode-generator, Capacitor Android SDK.

---

## 1. System Architecture & Technology Stack

### Frontend & Mobile Shell
* **Pure Client-Side ES Modules:** Structured into focused modules under `public/js/` (`config.js`, `state.js`, `firebase.js`, `backup.js`, `ui.js`, `actions.js`, `auth.js`, `app.js`) with cache-busted module versioning (`?v=3.23.2`) and live RBAC listener re-scoping in `auth.js`.
* **Accessible Responsive UI:**
  * Desktop (`>= 1024px`): Persistent collapsible `#app-sidebar` rail (`256px` expanded / `76px` compact icon rail, saved in `localStorage`) with semantic `<aside>` / `<nav>`, grouped links (`Workspace`, `Operations`, `Administration`), `.nav-label` spans, `aria-current="page"`, and `:focus-visible` outlines.
  * Tablet/Phone (`< 1024px`): Accessible slide-over drawer with interactive `#sidebar-backdrop`, `Escape` key handler + focus restoration, body scroll lock, and `< 768px` quick bottom navigation bar.
  * Theme & PWA: Light/Dark mode (`#1a365d` Hotel Navy & `#bfa76f` Hotel Gold), `manifest.json`, SVG/PNG icon suite (`public/icon.svg`, `public/icons/`).
* **PDF & Spreadsheet Generation:** `jsPDF` + `jspdf-autotable` for official PO Vouchers, Requisition Slips, Stocktake Sheets, Goods Received Notes (GRN), and Executive Landscape Reports; UTF-8 BOM + formula-sanitized CSV exports.
* **Android APK Wrapper (`android/`):** Capacitor Android WebView pointing to live/bundled web assets with native `AndroidFileBridge.saveFile(base64, filename, mimeType)` download integration and `window.handleAndroidBack` hardware back button routing.

### Backend (Firebase / Google Cloud)
* **Firebase Authentication:** Email/Password sign-in, session persistence, admin secondary-app user provisioning, and password reset emails.
* **Cloud Firestore:** Real-time multi-collection data sync protected by server-side RBAC in `firestore.rules`.
* **Cloud Functions (`functions/index.js`):** Automated server triggers (e.g., budget synchronization).

---

## 2. Core Procurement Workflows

The system enforces separation of duties and financial audit controls across two distinct flows:

### Flow A: Store Requisition (Internal Warehouse Stock Out)
1. **Creation (`Pending`):** Department staff selects exact items stocked in Store (locked to Store unit of measure to prevent unit mismatches); system validates live server stock + open unissued requisitions across all rows before submitting.
2. **Finance / GM Approval (`approve_requisitions`):** Finance Manager or General Manager reviews items, can **pin out / reject individual line items** (recalculating remaining approved total), and approves or rejects. *(Never modifies physical store stock.)*
3. **Store Issuance (`Partially Issued` / `Issued`):** Storekeeper dispenses quantities inside an atomic Firestore `runTransaction`: decrements `inventory.stock`, appends immutable `OUT` entries to `stock_movements`, and notifies the requester.

### Flow B: Purchase Order (External Vendor Procurement)
1. **Creation (`Pending`):** Department or Storekeeper submits external Purchase Order (optional **Direct Dept Use** flag vs Store Restock; optional **"I don't know price"** unknown-price toggle per line item).
2. **General Manager Approval (`approve_requests`):** GM reviews, can reject/pin out individual items with reasons, and approves (`Approved`).
3. **Purchasing Order Placement, Multi-Vendor Assignment & Shortage Handling:**
   * **Single or Multi-Vendor Per Item:** Purchasing picks a default vendor and/or assigns distinct Directory or custom vendors per line item, enters quoted unit prices, VAT %, and discounts.
   * **Cash Shortage / Partial Qty Consent (`Qty Consent Pending`):** When cash shortage or supplier stock limits Purchasing to fewer units than approved (e.g., 5 of 10 Pen), Purchasing enters the reduced `Order Qty` + mandatory shortage reason. The PO routes to **`Qty Consent Pending`**, requesting the **Requesting Department's permission** (**Accept Reduced Qty**, **Hold for Full Qty**, or **Cancel**) and immediately alerting **General Manager** and **Finance Manager**.
   * **Price Amendment Escalation (`Amendment Pending`):** First-time quotes on unpriced items, unit-price/total increases exceeding `priceAmendmentTolerancePct` (default `5%`), or quotes causing a monthly department budget overrun automatically route to GM sign-off (`Amendment Pending`).
4. **Goods Receipt (GRN) & Direct Department Handover:**
   * Storekeeper records delivered quantities and actual invoice prices atomically (`IN` movement in `stock_movements` + weighted average cost recalculation + GRN PDF + price variance alerts to GM/Finance/Purchasing).
   * For department-initiated POs, Storekeeper can check **Direct Issue to Requesting Department** right inside Receive Goods, issuing delivered stock immediately (`Partially Issued` / `Issued`) without a second requisition.

---

## 3. Roles & Permission Matrix

| Capability | User | Purchasing | Storekeeper | Finance Mgr | General Mgr | System Admin |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Submit Requests & Cancel Own `Pending` | Yes | Yes | Yes | Yes | Yes | Yes |
| Respond to Own `Qty Consent Pending` | Yes | — | — | — | Yes | Yes |
| Approve Store Requisitions (`approve_requisitions`) | — | — | — | Yes | Yes | Yes |
| Approve POs & Amendments (`approve_requests`) | — | — | — | — | Yes | Yes |
| Place POs, Multi-Vendor & Partial Qty Proposals | — | Yes | — | — | — | Yes |
| Manage Vendors Directory (`manage_vendors`) | — | Yes | — | — | Yes | Yes |
| Issue Store Stock & Receive POs (`issue_store_stock`, `receive_po_goods`, `manage_inventory`) | Granular | Granular | Yes | — | Granular | Yes |
| Manage Budgets & View Executive Reports | — | Reports | Reports | Reports | Yes | Yes |
| Manage Users, Branding & Encrypted Backups | — | — | — | — | Settings | Yes |

*(32 permissions grouped into 6 categories — Requests, Approvals, Purchasing, Store/Warehouse, Finance/Reports, System/Security — and 5 privilege tiers: Basic, Operational, Supervisory, Executive, Critical, persisted in `settings/permissions` with `UI + DB` / `UI` scope badges and enforced via `hasGranularPerm` in `firestore.rules`.)*

---

## 4. Firestore Data Model

### 4.1 `requests`
* **Core:** `requestType` (`'Requisition'` | `'Purchase Order'`), `department`, `priority`, `requiredBy`, `notes`, `forDepartmentUse`, `hasUnquotedItems`, `status` (`Pending`, `Approved`, `Qty Consent Pending`, `Amendment Pending`, `Ordered`, `Partially Received`, `Received`, `Partially Issued`, `Issued`, `Rejected`, `Cancelled`), `createdAt`, `createdBy`, `createdByEmail`.
* **Financials:** `items[]` (`name`, `quantity`, `originalRequestedQuantity`, `unit`, `price`, `estimatedPrice`, `priceUnknown`, `wasPriceUnknown`, `actualPrice`, `issuedQuantity`, `receivedQuantity`, `vendorId`, `supplier`, `rejectedByApprover`, `rejectedReason`), `rejectedItems[]`, `subtotalCost`, `discountAmount`, `taxRate`, `taxAmount`, `totalCost`, `actualTotalCost`, `estimatedTotalCost`, `originalApprovedTotalCost`.
* **Vendor & Fulfillment:** `supplier`, `vendorId`, `vendors[]`, `supplierTin`, `paymentTerms`, `orderRef`, `expectedDeliveryDate`, `purchasingNotes`, `orderedAt`, `orderedByEmail`, `grnHistory[]`, `deliveryNote`, `lastIssuedRecipient`.
* **Amendment & Shortage Consent:** `amendments[]`, `amendmentReason`, `shortagePending`, `shortageReason`, `shortageSummary`, `shortageProposedBy`, `shortageProposedByEmail`, `shortageProposedAt`, `requiresPriceAmendmentAfterConsent`, `shortageConsentDecision`, `shortageDecidedBy`, `shortageDecidedByEmail`, `shortageDecidedAt`.

### 4.2 `inventory`, `stock_movements`, `vendors`, `budgets`, `departments`, `settings`, `notifications`
* **`inventory`:** `name`, `category`, `unit`, `packageSize`, `stock`, `min`, `price`, `reorderPoint`.
* **`stock_movements` (Immutable):** `itemId`, `itemName`, `category`, `type` (`'IN'` | `'OUT'`), `quantity`, `previousStock`, `newStock`, `unitPrice`, `department`, `recipient`, `supplier`, `deliveryNote`, `reason`, `issuedBy`, `issuedByEmail`, `timestamp`.
* **`vendors`:** `name`, `tinNumber`, `contactPerson`, `phone`, `email`, `paymentTerms` (`Cash on Delivery`, `Advance Payment`, `50% Advance / 50% on Delivery`, `Pay Within 7 Days`, `Pay Within 15 Days`, `Pay Within 30 Days`, `Monthly Credit (End of Month)`, `Bank Transfer on Invoice`, `Petty Cash Reimbursement`), `orderCount`, `status`.
* **`budgets`:** `department`, `month` (`YYYY-MM`), `year`, `month_num`, `amount`.
* **`settings`:** `settings/hotel` (branding, currency, tax label, amendment tolerance, budget inclusion flags), `settings/permissions` (role matrix), `settings/backup` (Admin-only last backup & optional Cloudinary settings).
* **`notifications`:** `recipientRole`, `recipientRoles[]`, `recipientUserId`, `title`, `message`, `type`, `requestId`, `requestType`, `department`, `readBy[]`, `createdAt`.

---

## 5. Configuration, Verification & Deployment

Centralized constants and shared pure business logic reside in `public/js/config.js`:
* `PURCHASE_STATUSES`, `REQUISITION_STATUSES`, `COMMITTED_STATUSES`, `ALL_REQUEST_STATUSES`
* `UNITS`, `UNIT_LABELS` (`Pcs` -> `'Pcs (Pis)'`), `DEFAULT_UNIT_MULTIPLIERS`, `getUnitConversionFactor`
* `computeRequestTotals`, `computeBudgetImpact`, `evaluatePriceAmendment`, `extractRequestVendors`, `isDepartmentDirectPurchase`, `computeReportAnalytics`
* `saveBlobFile`, `saveJsPdfDocument`
* **Spark Date-Range & Read Guard Helpers:** `ACTIVE_WORKFLOW_STATUSES`, `SPARK_QUERY_LIMITS`, `getPresetDateRangeIso`, `validateDateRangeBounds`, `filterRequestsByDateRange` (bounds Dashboard, Orders, Reports, Stock Log & Reconciliation reads within Spark free quota)
* **Strict Unit, Catalog Price, Date & Cancel Helpers:** `getLockedStoreUnit`, `isUnitValidForStoreItem`, `resolveRequestItemUnitPrice`, `getLocalDateIsoString`, `isRequiredByDateValid`, `buildCancelRequestPayload`
* **DB-Level Notification Privacy & Hosting Hygiene:** `buildNotificationAudience` (`visibleTo` tags enforced in `firestore.rules` + composite index `(visibleTo CONTAINS, createdAt DESC)`); `firebase.json` excludes `**/*.log`.
* **Budget Rollups, Request Cloning & App Shell SW:** `computeMonthlyBudgetSpendMap`, `buildDuplicateRequestDraft`, `duplicateRequestToForm`, `handleSyncBudgetYearSpend`, network-first `public/sw.js` (`hotel-po-shell-v3.23.2`), and optional `android/key.properties` release signing in `android/app/build.gradle`.
* **Tier 3 Smart Approvals, Analytics, QR & Localization (`v3.23.0`):** `approvalTier1Max` + `needsMdSecondStageApproval` + `MD Approval Pending` dual sign-off in `firestore.rules`; `computeVendorScorecard` (0–100 score, on-time %, rejection %, price variance %, avg lead days in Vendors & Reports); `qrcode-generator@1.4.4` (pinned SHA-384 SRI) + `generateQrDataUrl` + header QR on all 9 vouchers + `downloadShelfLabelsPdf` + `?ref=`/`?sku=` deep-link handling; and `gregorianToEthiopian` / `formatEthiopianDate` (verified JDN epoch `1723856`) + `I18N_DICT` / `applyLanguagePreference` (`EN | አማ`).
* **Tier 2 Store, Kitchen & F&B Control (`v3.22.0`):** `DEFAULT_STORE_LOCATIONS`, `WASTE_REASONS`, `mergeInventoryBatches`, `computeExpiringBatches`, `computeWasteSummary`, `computeLocationStockAfterTransfer`; Batch/Expiry inputs in Receive Goods + `renderExpiringBatchesBanner`; `RSN` atomic return-to-store (`handleReturnToStoreSubmit`, `downloadRsnPdf`, `returnedToStoreTotal` budget credit in `computeMonthlyBudgetSpendMap`); Spoilage/Waste/Staff-Meal modal (`handleWasteLogSubmit`, optional Cloudinary upload, `handleLoadWasteReport`); and Multi-Store `STV` transfers (`store_transfers` collection, `STV` counter in `firestore.rules`, `handleStoreTransferSubmit`, `downloadStvPdf`).
* **Tier 1 Financial & Governance Suite (`v3.21.0`):** `computeWhtAmount`, `evaluateRfqCompliance`, `computeAssetLifetimeStats`, `defaultWhtRate` & `rfqThresholdAmount` in `settings/general`, WHT deduction inside `computePaymentSummary` (`netPayable = max(0, grossTotal - creditNoteTotal - whtAmount)`), PO/WO PDFs & CSV columns, `#rfq-modal` / `handleSaveRfqQuotes` / `downloadRfqPdf` (`rfqQuotes` rule in `firestore.rules`), `#asset-history-modal` / `handleOpenAssetHistory` (single-field bounded `assetReference` query), and immutable append-only `audit_logs` (`allow update, delete: if false`, in `BACKUP_COLLECTIONS`) with `writeAuditLog` & date-bounded `#audit-logs-card` viewer.
* **Service Categories & Catalog CRUD (`v3.20.0`):** `settings/service_categories` (1 read, live Add/Rename/Delete with batch update on rename) + `service_catalog` collection (added to `BACKUP_COLLECTIONS`), `SERVICE_BILLING_CYCLES`, `buildServiceRequestDraftFromCatalog`, `manage_services` permission (`UI + DB`, enforced in `firestore.rules`), `#services` section, `#service-item-modal`, `#req-service-catalog-select` quick-pick, and `vendorId`/`supplier`/`paymentTerms`/`inclusions` auto-fill into Service Orders, WO PDF, and JCC PDF.
* **Flow C — Service & Maintenance Work Orders (`v3.19.0`):** `SERVICE_CATEGORIES`, `SERVICE_TYPES`, `SERVICE_STATUSES`, `isServiceRequest`, `isExternalOrder`, `computeUpcomingServiceRenewals`, `WO-YYYY-NNNN` monotonic counter (`counters/requests_<year>.WO`), `complete_service_orders` permission (`UI + DB`), `showCompleteServiceModal` / `handleCompleteServiceSubmit`, `downloadWoPdf` & `downloadJccPdf`, `renderServiceRenewalsBanner`, and strict `firestore.rules` isolation (`isServiceDoc` / `isExternalDoc`) so service work never writes to `inventory` or `stock_movements`.
* **5 Official Branded PDF Vouchers (`v3.18.0`):** `VOUCHER_THEMES` (`navy`, `green`), `getVoucherPalette`, `isSafeLogoDataUrl`, `getDisplayVoucherCode`, `formatItemCode`, `computeGrnFinancials`; dedicated exporters `downloadSrvPdf`, `downloadSivPdf`, `downloadPrPdf`, `downloadPoPdf`, and upgraded `downloadGrnPdf` (plus smart `downloadRequestVoucherPdf` dispatcher); optional `purpose`, per-item `specification`/`itemCode`, PO `deliveryTerms`, GRN `receivingStore`, Settings logo upload (`handleHotelLogoFileSelect`), local/Amharic subtitle rendered via offscreen canvas PNG for Ethiopic glyph crispness, and `hotel-branding-form` persistence in `settings/general`.
* **Store Restock Budget Isolation & 30 Classified Permissions (`v3.17.0`):** `isStoreRestockPO` (`isRestockOrder === true || forDepartmentUse === false || department === 'Store'`), `budgetExcludeStoreRestock: true` default in `DEFAULT_HOTEL_SETTINGS` (`#setting-budget-exclude-restock`), `computeBudgetImpact` returning `{ hasBudget: false, excludedAsStoreRestock: true }`, Store Restock PO submission normalized to `department: 'Store'` while keeping `requestedByDepartment` for audit, `PERMISSION_LEVELS`, `scope` (`UI + DB` / `UI`), and 7 separated permissions (`submit_on_behalf_dept`, `upload_attachments`, `view_all_low_stock`, `manage_rtv`, `archive_requests`, `manage_departments`, `manage_roles_permissions`) enforced across `ui.js`, `actions.js`, and `firestore.rules` with sticky headers/first column, static Tailwind icon classes, level filter pills, and live per-category role counters.
* **Over-Purchase Approval Loop Fix (`v3.16.2`):** Added `promoteApprovedAmendmentItems` and `getEffectiveApprovedBaselineFactor`, fixed `evaluatePoOrderLineVariance` base-unit factor (`1` when `purchaseUnit === baseUnit`), transitioned quoted `Amendment Pending` POs directly to `Ordered` in `updateRequestStatus` (with narrow `firestore.rules` allowance `resource.data.status == 'Amendment Pending' && request.resource.data.status == 'Ordered'`), and updated Approvals button label to `Approve & Place Order`.
* **Credit Purchase Visibility & Unpaid Credit Alerts (`v3.16.1`):** `CREDIT_PAYMENT_TERMS`, `CREDIT_PAYMENT_TERMS_QUERY`, `isCreditPaymentTerm`, `isUnpaidCreditPO`, `findUnpaidCreditPOs`, `Credit` / `CreditUnpaid` filters in `matchesPaymentStatusFilter`, `creditCount` / `unpaidCreditCount` / `unpaidCreditBalance` in `computeApPaymentAnalytics`, Spark-safe `unpaidCreditsCache` live listener (`where('paymentStatus', 'in', ['Unpaid', 'Partially Paid'])`, `limit(100)`) + one-time `legacyCreditsCache` backfill (`where('paymentTerms', 'in', CREDIT_PAYMENT_TERMS_QUERY)`, `limit(100)`), visible `(Credit)` labels on Payment Terms dropdown options, `renderUnpaidCreditsBanner`, `buildCreditBadgeHtml`, `#order-po-credit-warning` live vendor/hotel alert, `showConfirmModal` safeguard in `handleMarkAsOrdered`, GM & Finance `credit_alert` notifications, and `[CREDIT]` markers on PO/GRN PDFs.
* **Mark Unbought PO Items (`v3.15.2`):** `resolvePoLineSelection`, `.order-po-bought-cb` / `#order-po-toggle-all-bought` inside `showOrderPOModal`, preserving reference prices while setting `notPurchased: true` & `quantity: 0` (routing to `Qty Consent Pending` for dept/GM review; cleared on **Hold (Full Qty)**; skipped cleanly in `showReceiveGoodsModal`, `handleReceiveGoodsSubmit`, `renderApprovals`, `showRequestDetailsModal`, PO/GRN PDFs, and CSV exports).
* **Flexible PO Purchase Units, Selectable Conversion Measure & Over-Purchase (`v3.15.1`):** `evaluatePoOrderLineVariance`, `resolveFactorToBaseUnit`, `.order-po-unit-select` / `.order-po-factor-input` / `.order-po-factor-unit-select` / `.order-po-factor-unit-custom` inside `showOrderPOModal` (converting e.g. `500 Gram → 0.5 Kg`, `250 ml → 0.25 Liter`, persisting `factorValue` & `factorUnit`), over-purchase escalation to `Amendment Pending` (with `hasOverPurchase`, `overPurchaseSummary`, `hasUnitChange`, `unitChangeSummary` shown inside GM Approvals), and automatic `conversionFactor` propagation through `handleReceiveGoodsSubmit` and `handleIssueRequisitionSubmit`.
* **v3.14.0 Enterprise Gap Closure:** `.github/workflows/ci.yml` + `npm test`, pinned SHA-384 SRI hashes on static CDNs (Font Awesome `6.4.0`, Chart.js `4.4.8`, jsPDF `2.5.1`, AutoTable `3.8.2`), sequential monotonic `counters/requests_<year>` (`PO-YYYY-NNNN` / `REQ-YYYY-NNNN`), Cloudinary direct attachments (`settings/attachments`, `uploadAttachmentToCloudinary`, `validateAttachmentFile`), optional Budget Carryover (`computeBudgetCarryoverAmount`, `handleApplyBudgetCarryover`), Auto-Replenishment Draft PO (`computeReplenishmentSuggestions`, `handleGenerateReplenishmentPO`), terminal Request Archival (`isRequestArchivable`, `handleToggleArchiveRequest`, `handleBulkArchiveRequests`), and optional EmailJS + `mailto:` alerts (`settings/email`, `buildEmailNotificationPayload`, `buildMailtoHref`).
* **AP Supplier Payments, Payment Tracker, RTV Credit Notes & Safe Attachments:** `PAYMENT_STATUSES`, `AP_TRACKABLE_STATUSES`, `isApTrackablePO`, `matchesPaymentStatusFilter`, `computeApPaymentAnalytics`, `computePaymentDueDateIso`, `computePaymentSummary`, `validateSafeAttachmentUrl`, `buildApBadgeHtml`, inline AP badges/filters/summary strip in **Orders** & **Reports** (`#my-requests-payment-filter`, `#report-payment-filter`, `#report-ap-summary`), `handleRecordPaymentSubmit`, `handleReturnToVendorSubmit`, `downloadRtvPdf`, `handleAddAttachmentSubmit`, and `manage_payments` permission enforced in `firestore.rules`.

### Verification Commands
```powershell
node --experimental-vm-modules tests/verify.mjs
firebase deploy --only "hosting,firestore:rules,firestore:indexes"
```

---

*Technical Documentation updated for v3.23.2 — Hotel PO System (`purchase-70a3f`).*
