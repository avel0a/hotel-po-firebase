/**
 * Automated pre-deploy verification & unit tests for Hotel PO System.
 * Run with: node --experimental-vm-modules tests/verify.mjs
 */

import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    escapeHtml,
    safeCsvCell,
    getUnitConversionFactor,
    roundQty,
    formatMoney,
    normalizeRole,
    isProtectedSystemRole,
    buildShortRoleLabel,
    resolveActiveRoles,
    buildDepartmentRolesReplacement,
    ROLES,
    DEFAULT_ROLE_PERMISSIONS,
    INVENTORY_ACCESS_PERMISSIONS,
    isPurchaseRequest,
    COMMITTED_STATUSES,
    debounce,
    computeRequestTotals,
    computeBudgetImpact,
    computePriceChangePct,
    getEffectiveRequestCost,
    isBudgetCountableRequest,
    evaluatePriceAmendment,
    UNITS,
    formatUnitLabel,
    extractRequestVendors,
    isDepartmentDirectPurchase,
    PURCHASE_STATUSES,
    computeReportAnalytics,
    safeExcelText,
    buildExcelReportDataset,
    PAYMENT_TERMS,
    DEFAULT_PAYMENT_TERM,
    normalizePaymentTerm,
    PERMISSION_CATEGORIES,
    PERMISSION_LEVELS,
    AVAILABLE_PERMISSIONS,
    LEGACY_PERMISSION_FALLBACK,
    doesInventoryMatchDepartment,
    isNotificationVisibleToUser,
    getLockedStoreUnit,
    isUnitValidForStoreItem,
    filterRequestsByMonth,
    resolveRequestItemUnitPrice,
    getLocalDateIsoString,
    isRequiredByDateValid,
    buildCancelRequestPayload,
    ACTIVE_WORKFLOW_STATUSES,
    SPARK_QUERY_LIMITS,
    getPresetDateRangeIso,
    validateDateRangeBounds,
    filterRequestsByDateRange,
    buildNotificationAudience,
    computeMonthlyBudgetSpendMap,
    buildDuplicateRequestDraft,
    PAYMENT_STATUSES,
    computePaymentDueDateIso,
    computePaymentSummary,
    computeWhtAmount,
    evaluateRfqCompliance,
    computeAssetLifetimeStats,
    DEFAULT_STORE_LOCATIONS,
    WASTE_REASONS,
    mergeInventoryBatches,
    computeExpiringBatches,
    computeWasteSummary,
    computeLocationStockAfterTransfer,
    I18N_DICT,
    t,
    gregorianToEthiopian,
    formatEthiopianDate,
    needsMdSecondStageApproval,
    computeVendorScorecard,
    buildVerifyQrUrl,
    parseVoucherRefCandidates,
    validateSafeAttachmentUrl,
    AP_TRACKABLE_STATUSES,
    isApTrackablePO,
    isCreditPaymentTerm,
    CREDIT_PAYMENT_TERMS_QUERY,
    isUnpaidCreditPO,
    findUnpaidCreditPOs,
    findUnpaidPayablePOs,
    matchesPaymentStatusFilter,
    computeApPaymentAnalytics,
    ATTACHMENT_MAX_BYTES,
    validateAttachmentFile,
    formatRequestNumber,
    getDisplayRequestRef,
    ARCHIVABLE_STATUSES,
    isRequestArchivable,
    getPreviousMonthPeriod,
    computeBudgetCarryoverAmount,
    computeReplenishmentSuggestions,
    buildMailtoHref,
    buildEmailNotificationPayload,
    evaluatePoOrderLineVariance,
    resolveFactorToBaseUnit,
    getEffectiveApprovedBaselineFactor,
    promoteApprovedAmendmentItems,
    resolvePoLineSelection,
    isStoreRestockPO,
    VOUCHER_THEMES,
    getVoucherPalette,
    isSafeLogoDataUrl,
    getDisplayVoucherCode,
    formatItemCode,
    computeGrnFinancials,
    SERVICE_CATEGORIES,
    SERVICE_BILLING_CYCLES,
    buildServiceRequestDraftFromCatalog,
    SERVICE_TYPES,
    SERVICE_STATUSES,
    isServiceRequest,
    isExternalOrder,
    computeUpcomingServiceRenewals
} from '../public/js/config.js';
import state, {
    rebuildMergedRequestsCache,
    patchRequestInCaches
} from '../public/js/state.js';
import {
    BACKUP_ENVELOPE_FORMAT,
    BACKUP_PLAIN_FORMAT,
    BACKUP_COLLECTIONS,
    serializeFirestoreValue,
    deserializeFirestoreValue,
    encryptBackupPayload,
    decryptBackupPayload,
    isEncryptedBackupEnvelope,
    validateBackupDataset,
    uploadEncryptedBackupToCloudinary,
    uploadAttachmentToCloudinary
} from '../public/js/backup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

// 1. Parse every frontend ES module using Node's native SourceTextModule parser
const jsFiles = ['config.js', 'state.js', 'firebase.js', 'backup.js', 'ui.js', 'actions.js', 'auth.js', 'app.js'];
for (const file of jsFiles) {
    const code = fs.readFileSync(path.join(rootDir, 'public', 'js', file), 'utf8');
    new vm.SourceTextModule(code, { identifier: file });
}
console.log(`✓ All ${jsFiles.length} ES modules parsed cleanly`);

// 1b. Cross-module named & default export binding verification
const exportsMap = {};
for (const file of jsFiles) {
    const src = fs.readFileSync(path.join(rootDir, 'public', 'js', file), 'utf8');
    const ex = new Set();
    for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+(\w+)/g)) ex.add(m[1]);
    for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
        m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop().trim()).filter(Boolean).forEach(n => ex.add(n));
    }
    if (/export\s+default\b/.test(src)) ex.add('default');
    exportsMap[file] = ex;
}
for (const file of jsFiles) {
    const src = fs.readFileSync(path.join(rootDir, 'public', 'js', file), 'utf8');
    for (const m of src.matchAll(/import\s+(?:(\w+)\s*,\s*)?\{([^}]+)\}\s+from\s+['"]\.\/([^'"]+)['"]/g)) {
        const targetFile = m[3].split('?')[0];
        const targetExports = exportsMap[targetFile];
        assert.ok(targetExports, `${file} imports missing module ${targetFile}`);
        if (m[1]) assert.ok(targetExports.has('default'), `${file} imports missing default export from ${targetFile}`);
        const names = m[2].split(',').map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
        for (const n of names) {
            assert.ok(targetExports.has(n), `${file} imports missing export "${n}" from ${targetFile}`);
        }
    }
}
console.log('✓ Cross-module import/export bindings verified');

// 2. Security helpers: XSS & CSV injection protection
assert.equal(
    escapeHtml(`<img src=x onerror="alert('xss')">`),
    '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;'
);
assert.equal(escapeHtml(null), '');
assert.equal(escapeHtml(0), '0');

assert.equal(safeCsvCell('=cmd|"/C calc"!A0'), '"\'=cmd|""/C calc""!A0"');
assert.equal(safeCsvCell('+SUM(A1:A2)'), "'+SUM(A1:A2)");
assert.equal(safeCsvCell('-5'), '-5');
assert.equal(safeCsvCell('Sugar, White'), '"Sugar, White"');
console.log('✓ XSS & CSV formula injection sanitization checks passed');

// 3. Unit conversion, floating-point rounding & debounce helper
assert.equal(getUnitConversionFactor('Bag', 'Kg', 25), 25);
assert.equal(getUnitConversionFactor('Box', 'Each', 1), 10);
assert.equal(getUnitConversionFactor('Kg', 'Kg', 25), 1);
assert.equal(roundQty(0.1 + 0.2), 0.3);
assert.equal(roundQty(10 - 3.3333333), 6.667);
assert.equal(formatMoney(125, 'USD'), 'USD 125.00');
assert.equal(formatMoney(null, 'Birr'), 'Birr 0.00');
assert.equal(typeof debounce(() => {}, 150), 'function');
console.log('✓ Package conversion, float precision, currency & debounce passed');

// 4. Role normalization & workflow classification
assert.equal(normalizeRole('Store Keeper'), 'Storekeeper');
assert.equal(normalizeRole('Storekeeper'), 'Storekeeper');
assert.equal(normalizeRole('  storekeeper  '), 'Storekeeper');
assert.equal(normalizeRole('Store'), 'Storekeeper');
assert.equal(normalizeRole(null), 'User');
assert.equal(isPurchaseRequest({ requestType: 'Purchase Order', department: 'Kitchen' }), true);
assert.equal(isPurchaseRequest({ requestType: 'Requisition', department: 'Kitchen' }), false);
assert.equal(isPurchaseRequest({ requestType: 'Requisition', department: 'Store' }), false);
assert.equal(isPurchaseRequest({ requestType: 'Requisition', department: 'Purchasing' }), false);
assert.equal(isPurchaseRequest({ department: 'Store' }), true);
assert.ok(INVENTORY_ACCESS_PERMISSIONS.includes('issue_store_stock') && INVENTORY_ACCESS_PERMISSIONS.includes('receive_po_goods'));
assert.ok(COMMITTED_STATUSES.includes('Ordered'));
assert.ok(COMMITTED_STATUSES.includes('Received'));
assert.ok(COMMITTED_STATUSES.includes('Issued'));
console.log('✓ Role normalization & workflow status checks passed');

// 5. Verify cache-buster consistency (?v=3.25.0) across entry points, ES module imports, and Firestore rules
const EXPECTED_CACHE_VER = '?v=3.25.0';
const indexHtml = fs.readFileSync(path.join(rootDir, 'public', 'index.html'), 'utf8');
assert.ok(indexHtml.includes(`/css/styles.css${EXPECTED_CACHE_VER}`), `index.html missing styles.css${EXPECTED_CACHE_VER}`);
assert.ok(indexHtml.includes(`/js/app.js${EXPECTED_CACHE_VER}`), `index.html missing app.js${EXPECTED_CACHE_VER}`);
for (const entry of ['app.js', 'auth.js', 'actions.js', 'ui.js', 'firebase.js']) {
    const src = fs.readFileSync(path.join(rootDir, 'public', 'js', entry), 'utf8');
    const relImports = [...src.matchAll(/from\s+['"](\.\/[^'"]+)['"]/g)].map(m => m[1]);
    assert.ok(relImports.length > 0, `${entry} expected relative ES module imports`);
    for (const spec of relImports) {
        assert.ok(spec.endsWith(EXPECTED_CACHE_VER), `${entry} import "${spec}" missing ${EXPECTED_CACHE_VER}`);
    }
}
const rulesSrc = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');
assert.ok(
    rulesSrc.includes('allow read: if isAdmin() || (isActiveUser() && settingId != \'backup\');'),
    'firestore.rules must short-circuit isAdmin() on /settings so backup collection queries succeed'
);
assert.ok(rulesSrc.includes('match /vendors/{vendorId}'), 'firestore.rules missing /vendors collection rules');
assert.ok(rulesSrc.includes("'Finance Manager'"), 'firestore.rules must support Finance Manager role');
assert.ok(rulesSrc.includes('visibleTo') && rulesSrc.includes("('uid:' + request.auth.uid) in resource.data.visibleTo"), 'firestore.rules must enforce DB-level notification privacy via visibleTo');
assert.ok(rulesSrc.includes("request.resource.data.get('requiredBy', '').matches("), 'firestore.rules must validate requiredBy YYYY-MM-DD format on create');
assert.ok(rulesSrc.includes('approve_requisitions'), 'firestore.rules must enforce store requisition approval permission');
assert.ok(rulesSrc.includes("'Amendment Pending'"), 'firestore.rules must permit PO price amendment approval flow');
assert.ok(rulesSrc.includes("'Qty Consent Pending'"), 'firestore.rules must permit partial qty shortage department consent flow');
assert.ok(rulesSrc.includes('hasGranularPerm('), 'firestore.rules must enforce multi-level granular permissions');
assert.ok(rulesSrc.includes("'place_purchase_orders'") && rulesSrc.includes("'issue_store_stock'") && rulesSrc.includes("'receive_po_goods'"), 'firestore.rules must enforce granular operational permissions');
assert.ok(rulesSrc.includes("'Cancelled'"), 'firestore.rules must allow requester cancellation of Pending requests');
assert.ok(BACKUP_COLLECTIONS.includes('vendors'), 'BACKUP_COLLECTIONS must include vendors');
console.log(`✓ Cache-buster (${EXPECTED_CACHE_VER}) & Firestore rule safety checks passed`);

// 6. Backup serialization, Web Crypto AES-256-GCM encryption & Cloudinary safety policy
class MockTimestamp {
    constructor(seconds, nanoseconds) {
        this.seconds = seconds;
        this.nanoseconds = nanoseconds;
    }
    toDate() {
        return new Date(this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6));
    }
}

const sampleDataset = {
    format: BACKUP_PLAIN_FORMAT,
    version: 1,
    exportedAt: '2026-11-25T21:00:00.000Z',
    hotelName: 'Skylight Grand Hotel',
    collections: {
        users: [{ id: 'u1', data: { email: 'admin@hotel.com', role: 'System Administrator' } }],
        requests: [{
            id: 'r1',
            data: serializeFirestoreValue({
                department: 'Kitchen',
                totalCost: 2450.5,
                createdAt: new MockTimestamp(1795600000, 123000000)
            })
        }]
    }
};

const restoredReq = deserializeFirestoreValue(sampleDataset.collections.requests[0].data, MockTimestamp);
assert.ok(restoredReq.createdAt instanceof MockTimestamp);
assert.equal(restoredReq.createdAt.seconds, 1795600000);
assert.equal(restoredReq.createdAt.nanoseconds, 123000000);

const summary = validateBackupDataset(sampleDataset);
assert.equal(summary.totalDocs, 2);
assert.equal(summary.counts.requests, 1);

await assert.rejects(
    () => encryptBackupPayload(sampleDataset, 'short'),
    /at least 6 characters/
);

const envelope = await encryptBackupPayload(sampleDataset, 'HotelStrongPass!2026', { hotelName: 'Skylight Grand Hotel' });
assert.equal(envelope.format, BACKUP_ENVELOPE_FORMAT);
assert.equal(envelope.alg, 'AES-256-GCM');
assert.ok(isEncryptedBackupEnvelope(envelope));
assert.ok(!JSON.stringify(envelope).includes('admin@hotel.com'), 'Encrypted envelope must not leak plaintext');

const decrypted = await decryptBackupPayload(envelope, 'HotelStrongPass!2026');
assert.equal(decrypted.collections.users[0].data.email, 'admin@hotel.com');
assert.equal(decrypted.collections.requests[0].data.totalCost, 2450.5);

await assert.rejects(
    () => decryptBackupPayload(envelope, 'WrongPassword123'),
    /Decryption failed/
);

const tampered = { ...envelope, ciphertext: 'AAAA' + envelope.ciphertext.slice(4) };
await assert.rejects(
    () => decryptBackupPayload(tampered, 'HotelStrongPass!2026'),
    /Decryption failed/
);

// Architectural guardrail: refuse unencrypted upload to Cloudinary
await assert.rejects(
    () => uploadEncryptedBackupToCloudinary({
        cloudName: 'demo-cloud',
        uploadPreset: 'unsigned_preset',
        encryptedEnvelope: sampleDataset
    }),
    /Security policy violation/
);
console.log('✓ AES-256-GCM encryption, Timestamp round-trip & Cloudinary security policy checks passed');

// 7. Enterprise Tax/Discount, Budget Overrun & Vendor Price Variance checks
const totals = computeRequestTotals({
    items: [{ price: 100, quantity: 2 }, { price: 50, quantity: 1 }],
    taxRate: 15,
    discountAmount: 50
});
assert.equal(totals.subtotal, 250);
assert.equal(totals.discountAmount, 50);
assert.equal(totals.taxAmount, 30);
assert.equal(totals.totalCost, 230);

// Budget overrun detection
const budgetImpact = computeBudgetImpact({
    req: { id: 'req_new', department: 'Kitchen', totalCost: 4000, createdAt: new Date(2026, 10, 15) },
    budgets: [{ department: 'Kitchen', month: '2026-11', amount: 10000 }],
    requests: [
        { id: 'r1', department: 'Kitchen', status: 'Approved', totalCost: 7500, createdAt: { toDate: () => new Date(2026, 10, 2) } }
    ]
});
assert.equal(budgetImpact.hasBudget, true);
assert.equal(budgetImpact.wouldExceed, true);
assert.equal(budgetImpact.exceededBy, 1500);
assert.equal(budgetImpact.remainingAfter, -1500);

// Vendor price variance & PO amendment tolerance evaluation
assert.equal(computePriceChangePct(100, 115), 15);
assert.equal(computePriceChangePct(200, 180), -10);
assert.equal(computePriceChangePct(0, 100), null);

// Finance Manager & Requisition approval role separation
assert.ok(ROLES.includes('Finance Manager'), 'ROLES must include Finance Manager');
assert.ok(DEFAULT_ROLE_PERMISSIONS['Finance Manager'].includes('approve_requisitions'));
assert.ok(!DEFAULT_ROLE_PERMISSIONS['Finance Manager'].includes('approve_requests'));
assert.ok(DEFAULT_ROLE_PERMISSIONS['General Manager'].includes('approve_requisitions'));
assert.ok(DEFAULT_ROLE_PERMISSIONS['General Manager'].includes('approve_requests'));

// Plain-English Payment Terms & legacy Net-X normalization
assert.ok(PAYMENT_TERMS.every(t => !/^Net\b/i.test(t)), 'PAYMENT_TERMS must not contain Net-X jargon');
assert.ok(PAYMENT_TERMS.includes('Cash on Delivery') && PAYMENT_TERMS.includes('Advance Payment'));
assert.ok(PAYMENT_TERMS.includes('50% Advance / 50% on Delivery') && PAYMENT_TERMS.includes('Pay Within 30 Days'));
assert.equal(normalizePaymentTerm('Net 30'), 'Pay Within 30 Days');
assert.equal(normalizePaymentTerm('Net 15'), 'Pay Within 15 Days');
assert.equal(normalizePaymentTerm('Net 7'), 'Pay Within 7 Days');
assert.equal(normalizePaymentTerm(''), DEFAULT_PAYMENT_TERM);

// Classified Multi-Level Permissions Schema
assert.equal(PERMISSION_CATEGORIES.length, 6, 'Expected 6 classified permission categories');
assert.ok(AVAILABLE_PERMISSIONS.length >= 20, 'Expected expanded granular permissions catalog');
const catIds = new Set(PERMISSION_CATEGORIES.map(c => c.id));
for (const p of AVAILABLE_PERMISSIONS) {
    assert.ok(catIds.has(p.category), `Permission ${p.id} has unknown category ${p.category}`);
    assert.ok(['Basic', 'Operational', 'Supervisory', 'Executive', 'Critical'].includes(p.level), `Permission ${p.id} has invalid level ${p.level}`);
}
assert.equal(DEFAULT_ROLE_PERMISSIONS['System Administrator'].length, AVAILABLE_PERMISSIONS.length);
assert.ok(DEFAULT_ROLE_PERMISSIONS['Purchasing'].includes('place_purchase_orders'));
assert.ok(DEFAULT_ROLE_PERMISSIONS['Storekeeper'].includes('issue_store_stock') && DEFAULT_ROLE_PERMISSIONS['Storekeeper'].includes('receive_po_goods'));
assert.ok('place_purchase_orders' in LEGACY_PERMISSION_FALLBACK);

// Effective request cost & configurable budget inclusion
assert.equal(getEffectiveRequestCost({ totalCost: 1000, actualTotalCost: 1250 }), 1250);
assert.equal(getEffectiveRequestCost({ totalCost: 850 }), 850);
const sampleReq = { status: 'Approved', requestType: 'Requisition', department: 'Kitchen', totalCost: 500 };
const samplePo = { status: 'Ordered', requestType: 'Purchase Order', department: 'Store', totalCost: 1500 };
const sampleDirectPo = { status: 'Ordered', requestType: 'Purchase Order', department: 'Kitchen', forDepartmentUse: true, totalCost: 1500 };
assert.equal(isBudgetCountableRequest(sampleReq, { budgetIncludeRequisitions: true }), true);
assert.equal(isBudgetCountableRequest(sampleReq, { budgetIncludeRequisitions: false }), false);
assert.equal(isBudgetCountableRequest(samplePo, { budgetIncludeRequisitions: false }), false);
assert.equal(isBudgetCountableRequest(samplePo, { budgetIncludeRequisitions: false, budgetExcludeStoreRestock: false }), true);
assert.equal(isBudgetCountableRequest(sampleDirectPo, { budgetIncludeRequisitions: false }), true);

// PO Amendment tolerance & budget overrun escalation checks
const savingsAmend = evaluatePriceAmendment({ originalTotal: 1000, amendedTotal: 900, tolerancePct: 5 });
assert.equal(savingsAmend.isChanged, true);
assert.equal(savingsAmend.isIncrease, false);
assert.equal(savingsAmend.requiresReapproval, false);

const minorAmend = evaluatePriceAmendment({ originalTotal: 1000, amendedTotal: 1040, tolerancePct: 5, budgetImpact: { hasBudget: true, wouldExceed: false } });
assert.equal(minorAmend.deltaPct, 4);
assert.equal(minorAmend.requiresReapproval, false);

const majorAmend = evaluatePriceAmendment({ originalTotal: 1000, amendedTotal: 1120, tolerancePct: 5 });
assert.equal(majorAmend.exceedsTolerance, true);
assert.equal(majorAmend.requiresReapproval, true);

const overrunAmend = evaluatePriceAmendment({ originalTotal: 1000, amendedTotal: 1030, tolerancePct: 5, budgetImpact: { hasBudget: true, wouldExceed: true, exceededBy: 200 } });
assert.equal(overrunAmend.exceedsTolerance, false);
assert.ok(overrunAmend.causesNewOverrun, true);
assert.equal(overrunAmend.requiresReapproval, true);

// 7b. Expanded Units (Pcs/Pis & metric conversions), Multi-Vendor, Unknown Price & Direct PO Handover
assert.ok(UNITS.includes('Pcs'), 'UNITS must include Pcs');
assert.ok(UNITS.includes('Dozen') && UNITS.includes('Sack') && UNITS.includes('Tray'), 'UNITS must include expanded choices');
assert.ok(formatUnitLabel('Pcs').toLowerCase().includes('pis'), 'Pcs unit label should show Pis alias for clarity');
assert.equal(getUnitConversionFactor('Gram', 'Kg'), 0.001);
assert.equal(getUnitConversionFactor('Kg', 'Gram'), 1000);
assert.equal(getUnitConversionFactor('ml', 'Liter'), 0.001);
assert.equal(getUnitConversionFactor('Dozen', 'Each', 1), 12);

const multiVendorPo = {
    supplier: 'Fallback Vendor',
    items: [
        { name: 'Milk', quantity: 10, price: 80, vendorId: 'v1', supplier: 'Dairy PLC' },
        { name: 'Cheese', quantity: 2, price: 350, vendorId: 'v1', supplier: 'Dairy PLC' },
        { name: 'Pipes', quantity: 5, price: 200, vendorId: 'v2', supplier: 'Hardware Co' }
    ]
};
const extractedVendors = extractRequestVendors(multiVendorPo);
assert.equal(extractedVendors.length, 2);
assert.equal(extractedVendors[0].name, 'Dairy PLC');
assert.equal(extractedVendors[0].subtotal, 1500);
assert.equal(extractedVendors[1].name, 'Hardware Co');
assert.equal(extractedVendors[1].subtotal, 1000);

const unquotedAmend = evaluatePriceAmendment({
    originalTotal: 1000,
    amendedTotal: 1020,
    tolerancePct: 5,
    hasUnquotedItems: true
});
assert.equal(unquotedAmend.hasFirstTimeQuotes, true);
assert.equal(unquotedAmend.requiresReapproval, true);

assert.equal(isDepartmentDirectPurchase({ requestType: 'Purchase Order', department: 'Kitchen' }), true);
assert.equal(isDepartmentDirectPurchase({ requestType: 'Purchase Order', department: 'Store' }), false);
assert.equal(isDepartmentDirectPurchase({ requestType: 'Purchase Order', department: 'Kitchen', forDepartmentUse: false }), false);
assert.ok(PURCHASE_STATUSES.includes('Issued'), 'PURCHASE_STATUSES must support direct-issued POs');
assert.ok(PURCHASE_STATUSES.includes('Qty Consent Pending'), 'PURCHASE_STATUSES must include Qty Consent Pending');
assert.ok(COMMITTED_STATUSES.includes('Qty Consent Pending'), 'COMMITTED_STATUSES must include Qty Consent Pending');

// 7c. Detailed report analytics (KPIs, variance, multi-vendor allocation, shortage tracking)
const analyticsSample = computeReportAnalytics([
    {
        id: 'po1',
        requestType: 'Purchase Order',
        department: 'Kitchen',
        status: 'Ordered',
        supplier: 'Dairy PLC, Bakery Ltd',
        estimatedTotalCost: 1000,
        totalCost: 1150,
        shortageConsentDecision: 'Accepted Reduced Qty',
        createdAt: { toDate: () => new Date(2026, 11, 5) },
        items: [
            { name: 'Milk', quantity: 5, price: 100, supplier: 'Dairy PLC' },
            { name: 'Flour', quantity: 10, price: 50, supplier: 'Bakery Ltd' }
        ]
    },
    {
        id: 'req1',
        requestType: 'Requisition',
        department: 'Housekeeping',
        status: 'Issued',
        totalCost: 300,
        createdAt: { toDate: () => new Date(2026, 11, 6) },
        items: [{ name: 'Soap', quantity: 30, price: 10 }]
    },
    {
        id: 'po2',
        requestType: 'Purchase Order',
        department: 'Kitchen',
        status: 'Rejected',
        totalCost: 500,
        createdAt: { toDate: () => new Date(2026, 11, 7) },
        items: [{ name: 'Pen', quantity: 10, price: 50 }]
    }
]);
assert.equal(analyticsSample.totalCount, 3);
assert.equal(analyticsSample.purchaseCount, 2);
assert.equal(analyticsSample.storeCount, 1);
assert.equal(analyticsSample.completedCount, 1);
assert.equal(analyticsSample.shortageCount, 1);
assert.equal(analyticsSample.poCommittedSpend, 1150);
assert.equal(analyticsSample.storeCommittedSpend, 300);
assert.equal(analyticsSample.totalCommittedSpend, 1450);
assert.equal(analyticsSample.varianceAmount, 150);
assert.equal(analyticsSample.completionRatePct, 50);
assert.equal(analyticsSample.vendors.length, 2);
assert.equal(analyticsSample.vendors[0].committedSpend, 575);
assert.equal(analyticsSample.vendors[1].committedSpend, 575);

console.log('✓ Tax/Discount totals, Budget Overrun guard, Units, Multi-Vendor, Unknown Price, Shortage Consent & Reports Analytics checks passed');

// 8. Native Android File Bridge & Browser fallback download checks
const { saveBlobFile, saveJsPdfDocument } = await import('../public/js/config.js');
const prevWindow = globalThis.window;
try {
    let bridged = null;
    globalThis.window = {
        AndroidFileBridge: {
            saveFile: (base64, filename, mimeType) => {
                bridged = { base64, filename, mimeType };
            }
        }
    };
    const origFileReader = globalThis.FileReader;
    globalThis.FileReader = class MockFileReader {
        readAsDataURL() {
            this.result = 'data:application/pdf;base64,JVBERi0xLjQ=';
            if (this.onloadend) this.onloadend();
        }
    };
    try {
        const resPdf = saveJsPdfDocument({ output: () => ({ type: 'application/pdf' }), save: () => { throw new Error('Should not call pdf.save inside APK'); } }, 'PO:123/test.pdf');
        assert.equal(resPdf, 'android');
        assert.deepEqual(bridged, { base64: 'JVBERi0xLjQ=', filename: 'PO_123_test.pdf', mimeType: 'application/pdf' });
    } finally {
        globalThis.FileReader = origFileReader;
    }

    let browserSavedName = null;
    globalThis.window = {};
    const resFallback = saveJsPdfDocument({ save: (name) => { browserSavedName = name; } }, 'GRN_001.pdf');
    assert.equal(resFallback, 'browser');
    assert.equal(browserSavedName, 'GRN_001.pdf');
    assert.equal(typeof saveBlobFile, 'function');
} finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
}
console.log('✓ Android File Bridge & browser download fallback checks passed');

// 9. Store Unit Lock, Dept Low Stock, Notification Isolation, 15% Inclusive/Exclusive VAT & Monthly Reset Checks
assert.equal(getLockedStoreUnit({ unit: 'Kg' }), 'Kg');
assert.equal(isUnitValidForStoreItem('Kg', { unit: 'Kg' }), true);
assert.equal(isUnitValidForStoreItem('mg', { unit: 'Kg' }), false);
assert.equal(isUnitValidForStoreItem('Other', { unit: 'Kg' }), false);
assert.equal(isUnitValidForStoreItem('Gram', { unit: 'Kg' }), false);
assert.equal(isUnitValidForStoreItem('Each', { unit: '' }), true);

assert.equal(doesInventoryMatchDepartment({ category: 'Food&Beverage' }, 'Food and Beverage'), true);
assert.equal(doesInventoryMatchDepartment({ category: 'Front Desk' }, 'Front Office'), true);
assert.equal(doesInventoryMatchDepartment({ category: 'Kitchen' }, 'Kitchen'), true);
assert.equal(doesInventoryMatchDepartment({ category: 'Maintenance' }, 'Kitchen'), false);

// Legacy personal notification with leaked recipientRole:'All' MUST be visible ONLY to recipientUserId
const leakedPersonalNotif = { recipientRole: 'All', recipientUserId: 'u_spa', title: 'Your SPA Request Was Approved' };
assert.equal(isNotificationVisibleToUser(leakedPersonalNotif, { userId: 'u_spa', userRole: 'User', userDepartment: 'SPA' }), true);
assert.equal(isNotificationVisibleToUser(leakedPersonalNotif, { userId: 'u_chef', userRole: 'User', userDepartment: 'Kitchen' }), false);
assert.equal(isNotificationVisibleToUser(leakedPersonalNotif, { userId: 'u_admin', userRole: 'System Administrator', userDepartment: 'IT' }), false);

const gmNotif = { recipientRole: 'General Manager', recipientUserId: null, title: 'New Purchase Order Submitted' };
assert.equal(isNotificationVisibleToUser(gmNotif, { userId: 'u_gm', userRole: 'General Manager', userDepartment: 'Management' }), true);
assert.equal(isNotificationVisibleToUser(gmNotif, { userId: 'u_chef', userRole: 'User', userDepartment: 'Kitchen' }), false);

// Inclusive VAT (unmarked default = 15% included) vs Exclusive VAT (marked = +15% added on top)
const vatIncl = computeRequestTotals({ items: [{ price: 115, quantity: 1 }], taxRate: 15, discountAmount: 0, taxIncluded: true });
assert.equal(vatIncl.taxIncluded, true);
assert.equal(vatIncl.subtotal, 115);
assert.equal(vatIncl.taxAmount, 15);
assert.equal(vatIncl.totalCost, 115);

const vatExcl = computeRequestTotals({ items: [{ price: 100, quantity: 1 }], taxRate: 15, discountAmount: 0, taxIncluded: false });
assert.equal(vatExcl.taxIncluded, false);
assert.equal(vatExcl.subtotal, 100);
assert.equal(vatExcl.taxAmount, 15);
assert.equal(vatExcl.totalCost, 115);

// Monthly dashboard reset filtering
const decRef = new Date(2026, 11, 19); // Dec 2026
const monthFiltered = filterRequestsByMonth([
    { id: 'r_dec', createdAt: { toDate: () => new Date(2026, 11, 2) } },
    { id: 'r_nov', createdAt: { toDate: () => new Date(2026, 10, 29) } },
    { id: 'r_prev_yr', createdAt: { toDate: () => new Date(2025, 11, 15) } },
    { id: 'r_pending_ts', createdAt: null }
], decRef);
assert.deepEqual(monthFiltered.map(r => r.id), ['r_dec', 'r_pending_ts']);

// Department Requisition locked Store catalog price checks (cannot edit Store price on Requisition)
assert.equal(
    resolveRequestItemUnitPrice({ submittedPrice: 999, invItem: { id: 'oil', price: 185 }, isRequisition: true }),
    185
);
assert.equal(
    resolveRequestItemUnitPrice({ submittedPrice: 50, invItem: null, isRequisition: true }),
    0
);
assert.equal(
    resolveRequestItemUnitPrice({ submittedPrice: 999, invItem: { id: 'oil', price: 185 }, isRequisition: true, priceUnknown: true }),
    185
);
assert.equal(
    resolveRequestItemUnitPrice({ submittedPrice: 240, invItem: { id: 'oil', price: 185 }, isRequisition: false }),
    240
);
assert.equal(
    resolveRequestItemUnitPrice({ submittedPrice: 240, invItem: { id: 'oil', price: 185 }, isRequisition: false, priceUnknown: true }),
    0
);
const uiSrc = fs.readFileSync(path.join(rootDir, 'public', 'js', 'ui.js'), 'utf8');
const actionsSrc = fs.readFileSync(path.join(rootDir, 'public', 'js', 'actions.js'), 'utf8');
assert.ok(uiSrc.includes('export function syncRowPriceLock'), 'ui.js must expose syncRowPriceLock');
assert.ok(actionsSrc.includes('resolveRequestItemUnitPrice('), 'actions.js must enforce authoritative Store catalog price on submission');

// Required By Date validation (today or future only) & user Pending cancel payload / modal stacking
const refLocalDate = new Date(2026, 11, 19, 1, 15);
assert.equal(getLocalDateIsoString(refLocalDate), '2026-12-19');
assert.equal(isRequiredByDateValid('2026-12-19', refLocalDate), true);
assert.equal(isRequiredByDateValid('2026-12-25', refLocalDate), true);
assert.equal(isRequiredByDateValid('2026-12-18', refLocalDate), false);
assert.equal(isRequiredByDateValid('2026-02-30', new Date(2026, 1, 1)), false);
assert.equal(isRequiredByDateValid('', refLocalDate), false);

const pendingCancel = buildCancelRequestPayload({ status: 'Pending', userId: 'u_req', nowToken: 'TS' });
assert.deepEqual(Object.keys(pendingCancel).sort(), ['cancelledAt', 'cancelledBy', 'status']);
assert.equal(pendingCancel.status, 'Cancelled');
assert.equal('shortagePending' in pendingCancel, false);

const consentCancel = buildCancelRequestPayload({
    status: 'Qty Consent Pending',
    userId: 'u_req',
    userEmail: 'kitchen@hotel.com',
    nowToken: 'TS'
});
assert.equal(consentCancel.status, 'Cancelled');
assert.equal(consentCancel.shortagePending, false);
assert.equal(consentCancel.shortageConsentDecision, 'Cancelled by Requester');

assert.ok(indexHtml.includes('id="confirm-modal" class="modal fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[65]'), 'confirm-modal must sit above request-details-modal z-[60]');
assert.ok(rulesSrc.includes("'shortagePending'"), 'firestore.rules Pending cancel allowlist should permit shortagePending compatibility');
assert.ok(uiSrc.includes('export function syncReqDateMin'), 'ui.js must expose syncReqDateMin');
assert.ok(actionsSrc.includes('isRequiredByDateValid(') && actionsSrc.includes('buildCancelRequestPayload('), 'actions.js must enforce date & clean cancel payload');

// Spark Plan Quota Guard: Date-Range Bounded Queries & Cache Consolidation Checks
assert.ok(Array.isArray(ACTIVE_WORKFLOW_STATUSES) && ACTIVE_WORKFLOW_STATUSES.includes('Pending') && ACTIVE_WORKFLOW_STATUSES.includes('Ordered'));
assert.ok(!ACTIVE_WORKFLOW_STATUSES.includes('Issued') && !ACTIVE_WORKFLOW_STATUSES.includes('Cancelled'));
assert.ok(SPARK_QUERY_LIMITS.STARTUP_ACTIVE <= 200 && SPARK_QUERY_LIMITS.STARTUP_USER_RECENT <= 50);

const presetToday = getPresetDateRangeIso('today', new Date(2026, 11, 19));
assert.deepEqual(presetToday, { fromDate: '2026-12-19', toDate: '2026-12-19' });
const preset7d = getPresetDateRangeIso('7d', new Date(2026, 11, 19));
assert.deepEqual(preset7d, { fromDate: '2026-12-13', toDate: '2026-12-19' });
const presetMonth = getPresetDateRangeIso('month', new Date(2026, 11, 19));
assert.deepEqual(presetMonth, { fromDate: '2026-12-01', toDate: '2026-12-19' });
const presetPrevMonth = getPresetDateRangeIso('prev_month', new Date(2026, 11, 19));
assert.deepEqual(presetPrevMonth, { fromDate: '2026-11-01', toDate: '2026-11-30' });

assert.equal(validateDateRangeBounds('', '2026-12-19').valid, false);
assert.equal(validateDateRangeBounds('2026-12-20', '2026-12-19').valid, false);
assert.equal(validateDateRangeBounds('2025-01-01', '2026-12-19', { maxDays: 366 }).valid, false);
const validBounds = validateDateRangeBounds('2026-12-01', '2026-12-19', { maxDays: 366 });
assert.equal(validBounds.valid, true);
assert.equal(validBounds.spanDays, 19);

const rangeRows = filterRequestsByDateRange([
    { id: 'in_start', createdAt: { toDate: () => new Date(2026, 11, 1, 0, 5) } },
    { id: 'in_end', createdAt: { toDate: () => new Date(2026, 11, 19, 23, 50) } },
    { id: 'out_before', createdAt: { toDate: () => new Date(2026, 10, 30, 23, 59) } },
    { id: 'out_after', createdAt: { toDate: () => new Date(2026, 11, 20, 0, 0) } }
], '2026-12-01', '2026-12-19');
assert.deepEqual(rangeRows.map(r => r.id), ['in_start', 'in_end']);

state.activeRequestsCache = [{ id: 'reqA', status: 'Pending' }];
state.monthRequestsCache = [{ id: 'reqA', status: 'Approved' }, { id: 'reqB', status: 'Issued' }];
state.myRequestsRangeCache = [{ id: 'reqB', status: 'Issued' }, { id: 'reqC', status: 'Rejected' }];
state.reportsRangeCache = [];
state.dashboardRangeCache = [];
const mergedSet = rebuildMergedRequestsCache(state);
assert.equal(mergedSet.length, 3);
assert.equal(mergedSet.find(r => r.id === 'reqA').status, 'Pending');
patchRequestInCaches('reqB', { status: 'Cancelled' }, state);
assert.equal(state.monthRequestsCache.find(r => r.id === 'reqB').status, 'Cancelled');
assert.equal(state.myRequestsRangeCache.find(r => r.id === 'reqB').status, 'Cancelled');
state.activeRequestsCache = [];
state.monthRequestsCache = [];
state.myRequestsRangeCache = [];
state.allRequestsCache = [];

const authSrc = fs.readFileSync(path.join(rootDir, 'public', 'js', 'auth.js'), 'utf8');
assert.ok(authSrc.includes('ACTIVE_WORKFLOW_STATUSES') && authSrc.includes('SPARK_QUERY_LIMITS'), 'auth.js must enforce Spark startup limits');
assert.ok(!authSrc.includes("onSnapshot(movementsQuery"), 'auth.js must not auto-subscribe to 500 stock_movements on login');
assert.ok(indexHtml.includes('id="my-requests-date-prompt"') && indexHtml.includes('id="reports-date-prompt"'), 'index.html must include Date Range prompts on Orders & Reports');
assert.ok(indexHtml.includes('id="dashboard-load-range-btn"') && !indexHtml.includes('id="dashboard-scope-all-btn"'), 'Dashboard must replace All Time with bounded Date Range query');

// Step 1 Hardening: Hosting log exclusion + DB-level notification audience scoping
const firebaseCfg = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'));
assert.ok(firebaseCfg.hosting.ignore.includes('**/*.log'), 'firebase.json must ignore **/*.log');
assert.equal(fs.existsSync(path.join(rootDir, 'public', 'firebase-debug.log')), false, 'public/firebase-debug.log must be removed');
assert.equal(fs.existsSync(path.join(rootDir, 'public', 'pglite-debug.log')), false, 'public/pglite-debug.log must be removed');

assert.deepEqual(buildNotificationAudience({ recipientRole: 'General Manager', recipientUserId: 'u_chef' }), ['uid:u_chef']);
assert.deepEqual(
    buildNotificationAudience({ recipientRole: 'Finance Manager', recipientRoles: ['Finance Manager', 'General Manager'] }).sort(),
    ['role:Finance Manager', 'role:General Manager']
);
const broadcastTags = buildNotificationAudience({ recipientRole: 'All' });
assert.ok(broadcastTags.includes('role:User') && broadcastTags.includes('role:Storekeeper') && broadcastTags.includes('role:General Manager'));
assert.equal(isNotificationVisibleToUser({ visibleTo: ['uid:u_spa'], title: 'Private' }, { userId: 'u_chef', userRole: 'User', userDepartment: 'Kitchen' }), false);
assert.equal(isNotificationVisibleToUser({ visibleTo: ['uid:u_spa'], title: 'Private' }, { userId: 'u_spa', userRole: 'User', userDepartment: 'SPA' }), true);
assert.ok(authSrc.includes("where('visibleTo', 'array-contains'"), 'auth.js must query notifications via array-contains visibleTo');
assert.ok(actionsSrc.includes('buildNotificationAudience('), 'actions.js must populate visibleTo on every notification');

// Step 2 Hardening & UX: Monthly Budget Spend Rollups, Duplicate/Resubmit Draft, Service Worker & Release Keystore Config
const spendMap = computeMonthlyBudgetSpendMap([
    { department: 'Kitchen', requestType: 'Purchase Order', status: 'Ordered', totalCost: 1200, createdAt: { toDate: () => new Date(2026, 10, 5) } },
    { department: 'Kitchen', requestType: 'Purchase Order', status: 'Received', actualTotalCost: 1350, totalCost: 1200, createdAt: { toDate: () => new Date(2026, 10, 20) } },
    { department: 'Kitchen', requestType: 'Purchase Order', status: 'Rejected', totalCost: 900, createdAt: { toDate: () => new Date(2026, 10, 21) } },
    { department: 'SPA', requestType: 'Requisition', status: 'Issued', totalCost: 400, createdAt: { toDate: () => new Date(2026, 11, 2) } }
], { budgetIncludeRequisitions: true });
assert.equal(spendMap.get('2026-11::Kitchen'), 2550);
assert.equal(spendMap.get('2026-12::SPA'), 400);

const dupDraft = buildDuplicateRequestDraft({
    requestType: 'Purchase Order',
    department: 'Kitchen',
    priority: 'High',
    notes: 'Monthly flour',
    taxIncluded: false,
    taxRate: 15,
    discountAmount: 50,
    items: [{ name: 'Flour', quantity: 5, originalRequestedQuantity: 10, unit: 'Bag', estimatedPrice: 120, price: 140, priceUnknown: false }]
}, { currentUserDepartment: 'SPA', canOverrideDept: true });
assert.equal(dupDraft.requestType, 'Purchase Order');
assert.equal(dupDraft.department, 'Kitchen');
assert.equal(dupDraft.shouldOverrideDept, true);
assert.equal(dupDraft.items[0].quantity, 10);
assert.equal(dupDraft.items[0].price, 120);
assert.equal(dupDraft.taxIncluded, false);

const swSrc = fs.readFileSync(path.join(rootDir, 'public', 'sw.js'), 'utf8');
assert.ok(swSrc.includes(`hotel-po-shell-v3.25.0`), 'sw.js cache version must match 3.25.0');
assert.ok(swSrc.includes('url.origin !== self.location.origin'), 'sw.js must bypass Firebase/external origins');
assert.ok(indexHtml.includes('id="sync-budget-spend-btn"'), 'index.html must expose Sync Year Spend button');
assert.ok(uiSrc.includes('export function duplicateRequestToForm'), 'ui.js must expose duplicateRequestToForm');
assert.ok(actionsSrc.includes('export async function handleSyncBudgetYearSpend'), 'actions.js must expose handleSyncBudgetYearSpend');
const gradlePath = path.join(rootDir, 'android', 'app', 'build.gradle');
if (fs.existsSync(gradlePath)) {
    const gradleSrc = fs.readFileSync(gradlePath, 'utf8');
    assert.ok(gradleSrc.includes('key.properties'), 'android/app/build.gradle must support optional key.properties release signing');
}

// Step 3 Enterprise Features: AP Supplier Payments, RTV Credit Notes & Safe HTTPS Attachments
assert.deepEqual(PAYMENT_STATUSES, ['Unpaid', 'Partially Paid', 'Paid']);
assert.equal(computePaymentDueDateIso('2026-12-01', 'Pay Within 15 Days'), '2026-12-16');
assert.equal(computePaymentDueDateIso('2026-12-01', 'Monthly Credit (End of Month)'), '2026-12-31');
assert.equal(computePaymentDueDateIso('2026-12-01', 'Cash on Delivery'), '2026-12-01');

const apPartial = computePaymentSummary({
    requestType: 'Purchase Order', status: 'Received', totalCost: 1000, creditNoteTotal: 200, paidAmount: 300, paymentDueDate: '2026-12-10'
}, new Date(2026, 11, 20));
assert.equal(apPartial.netPayable, 800);
assert.equal(apPartial.balanceDue, 500);
assert.equal(apPartial.paymentStatus, 'Partially Paid');
assert.equal(apPartial.isOverdue, true);

const apPaidAfterRtv = computePaymentSummary({
    requestType: 'Purchase Order', status: 'Received', totalCost: 1000, creditNoteTotal: 400, paidAmount: 600, paymentDueDate: '2026-12-30'
}, new Date(2026, 11, 20));
assert.equal(apPaidAfterRtv.balanceDue, 0);
assert.equal(apPaidAfterRtv.paymentStatus, 'Paid');
assert.equal(apPaidAfterRtv.isOverdue, false);

assert.equal(validateSafeAttachmentUrl('https://drive.google.com/file/d/abc/view').valid, true);
assert.equal(validateSafeAttachmentUrl('http://insecure.example.com/inv.pdf').valid, false);
assert.equal(validateSafeAttachmentUrl('javascript:alert(1)').valid, false);
assert.equal(validateSafeAttachmentUrl('data:text/html,<h1>x</h1>').valid, false);

assert.ok(rulesSrc.includes("'manage_payments'") && rulesSrc.includes("'rtvHistory'") && rulesSrc.includes("'attachments'"), 'firestore.rules must enforce AP payments, RTV, and attachments');
assert.ok(AVAILABLE_PERMISSIONS.some(p => p.id === 'manage_payments'), 'AVAILABLE_PERMISSIONS must include manage_payments');
assert.ok(indexHtml.includes('id="record-payment-modal"') && indexHtml.includes('id="rtv-modal"') && indexHtml.includes('id="attachments-modal"'), 'index.html must include AP, RTV, and attachments modals');
assert.ok(actionsSrc.includes('extractRequestVendors(req).map(v => typeof v === \'string\' ? v : v.name)'), 'CSV export must format vendor names cleanly instead of [object Object]');

// AP Payment Tracker (v3.13.1 + v3.19.0 Completed Service Orders)
assert.deepEqual(AP_TRACKABLE_STATUSES, ['Ordered', 'Partially Received', 'Received', 'Partially Issued', 'Issued', 'Completed']);
const samplePos = [
    { id: 'po_paid', requestType: 'Purchase Order', status: 'Received', totalCost: 1000, paidAmount: 1000, paymentDueDate: '2026-12-05' },
    { id: 'po_partial_late', requestType: 'Purchase Order', status: 'Ordered', totalCost: 1000, creditNoteTotal: 200, paidAmount: 300, paymentDueDate: '2026-12-10' },
    { id: 'po_unpaid_ok', requestType: 'Purchase Order', status: 'Partially Received', totalCost: 450, paidAmount: 0, paymentDueDate: '2026-12-30' },
    { id: 'po_unpaid_late', requestType: 'Purchase Order', status: 'Issued', totalCost: 250, paidAmount: 0, paymentDueDate: '2026-12-15' },
    { id: 'po_pending', requestType: 'Purchase Order', status: 'Pending', totalCost: 900, paidAmount: 0, paymentDueDate: '2026-12-01' },
    { id: 'req_issued', requestType: 'Requisition', status: 'Issued', totalCost: 500, paidAmount: 0 }
];
const apRefDate = new Date(2026, 11, 20);
assert.equal(isApTrackablePO(samplePos[0]), true);
assert.equal(isApTrackablePO(samplePos[4]), false);
assert.equal(isApTrackablePO(samplePos[5]), false);
assert.equal(samplePos.filter(r => matchesPaymentStatusFilter(r, '', apRefDate)).length, 6);
assert.deepEqual(samplePos.filter(r => matchesPaymentStatusFilter(r, 'Paid', apRefDate)).map(r => r.id), ['po_paid']);
assert.deepEqual(samplePos.filter(r => matchesPaymentStatusFilter(r, 'Partially Paid', apRefDate)).map(r => r.id), ['po_partial_late']);
assert.deepEqual(samplePos.filter(r => matchesPaymentStatusFilter(r, 'Unpaid', apRefDate)).map(r => r.id), ['po_unpaid_ok', 'po_unpaid_late']);
assert.deepEqual(samplePos.filter(r => matchesPaymentStatusFilter(r, 'Overdue', apRefDate)).map(r => r.id), ['po_partial_late', 'po_unpaid_late']);

const apStats = computeApPaymentAnalytics(samplePos, apRefDate);
assert.deepEqual(apStats, {
    trackedCount: 4,
    unpaidCount: 2,
    partialCount: 1,
    paidCount: 1,
    overdueCount: 2,
    creditCount: 0,
    unpaidCreditCount: 0,
    unpaidCreditBalance: 0,
    totalNetPayable: 2500,
    totalPaid: 1300,
    totalBalanceDue: 1200,
    overdueAmount: 750
});

assert.ok(indexHtml.includes('id="my-requests-payment-filter"'), 'index.html must include Orders payment filter');
assert.ok(indexHtml.includes('id="report-payment-filter"'), 'index.html must include Reports payment filter');
assert.ok(indexHtml.includes('id="report-ap-summary"'), 'index.html must include Reports AP summary strip');
const appSrc = fs.readFileSync(path.join(rootDir, 'public', 'js', 'app.js'), 'utf8');
assert.ok(uiSrc.includes('function buildApBadgeHtml(') && uiSrc.includes('matchesPaymentStatusFilter(') && uiSrc.includes('computeApPaymentAnalytics('), 'ui.js must render AP badges, filter & summary');
assert.ok(appSrc.includes('my-requests-payment-filter') && appSrc.includes('report-payment-filter'), 'app.js must wire AP payment filter listeners');

// v3.14.0 Enterprise Gap Closure: CI, SRI, Sequential PO#, Cloudinary Upload, Carryover, Auto-Replenish, Archival & EmailJS
assert.equal(formatRequestNumber(true, 2026, 7), 'PO-2026-0007');
assert.equal(formatRequestNumber(false, 2026, 123), 'REQ-2026-0123');
assert.equal(getDisplayRequestRef({ id: 'abcdefgh123', requestNumber: 'PO-2026-0042' }), 'PO-2026-0042');
assert.equal(getDisplayRequestRef({ id: 'abcdefgh123' }), '#abcdefgh');

assert.equal(validateAttachmentFile({ name: 'inv.pdf', type: 'application/pdf', size: 2048 }).valid, true);
assert.equal(validateAttachmentFile({ name: 'pic.jpg', type: 'image/jpeg', size: 2048 }).valid, true);
assert.equal(validateAttachmentFile({ name: 'evil.svg', type: 'image/svg+xml', size: 100 }).valid, false);
assert.equal(validateAttachmentFile({ name: 'xss.html', type: 'text/html', size: 100 }).valid, false);
assert.equal(validateAttachmentFile({ name: 'huge.pdf', type: 'application/pdf', size: ATTACHMENT_MAX_BYTES + 1 }).valid, false);
assert.equal(typeof uploadAttachmentToCloudinary, 'function');

assert.equal(getPreviousMonthPeriod('2026-01'), '2025-12');
assert.equal(getPreviousMonthPeriod('2026-12'), '2026-11');
const co = computeBudgetCarryoverAmount({
    department: 'Kitchen',
    period: '2026-12',
    budgets: [{ department: 'Kitchen', month: '2026-11', amount: 5000, carryoverAmount: 500, spentAmount: 4200 }],
    liveSpendMap: new Map()
});
assert.deepEqual(co, { amount: 1300, fromPeriod: '2026-11' });

const repl = computeReplenishmentSuggestions({
    inventoryItems: [
        { id: 'i1', name: 'Sugar', stock: 2, min: 10, reorderQty: 25 },
        { id: 'i2', name: 'Salt', stock: 1, min: 5, reorderQty: 0 },
        { id: 'i3', name: 'Flour', stock: 20, min: 10, reorderQty: 10 },
        { id: 'i4', name: 'Coffee', stock: 0, min: 4, reorderQty: 10 }
    ],
    requests: [
        { requestType: 'Purchase Order', status: 'Ordered', items: [{ itemId: 'i4', name: 'Coffee', quantity: 10 }] }
    ]
});
assert.equal(repl.skippedOpenCount, 1);
assert.deepEqual(repl.suggestions.map(s => [s.item.id, s.suggestedQty]), [['i1', 25], ['i2', 9]]);

assert.deepEqual(ARCHIVABLE_STATUSES, ['Issued', 'Received', 'Completed', 'Rejected', 'Cancelled']);
assert.equal(isRequestArchivable({ status: 'Issued', archived: false }), true);
assert.equal(isRequestArchivable({ status: 'Issued', archived: true }), false);
assert.equal(isRequestArchivable({ status: 'Pending', archived: false }), false);

assert.ok(buildMailtoHref({ to: 'gm@hotel.com', subject: 'PO 1', body: 'Hello' }).startsWith('mailto:gm%40hotel.com?subject='));
assert.equal(buildEmailNotificationPayload({ config: { enabled: false }, toEmail: 'a@b.com' }), null);
const emailBody = buildEmailNotificationPayload({
    config: { enabled: true, serviceId: 'svc', templateId: 'tpl', publicKey: 'pub' },
    toEmail: 'gm@hotel.com',
    subject: 'Alert',
    message: 'Test',
    requestRef: 'PO-2026-0001'
});
assert.equal(emailBody.service_id, 'svc');
assert.equal(emailBody.template_params.request_ref, 'PO-2026-0001');

// Verify SRI hashes on static CDNs & CI workflow
const ciPath = path.join(rootDir, '.github', 'workflows', 'ci.yml');
if (fs.existsSync(ciPath)) {
    const ciSrc = fs.readFileSync(ciPath, 'utf8');
    assert.ok(ciSrc.includes('npm test') && ciSrc.includes('node --check'), 'CI workflow must run syntax checks and npm test');
}
assert.ok(indexHtml.includes('integrity="sha384-iw3OoTErCYJJB9mCa8LNS2hbsQ7M3C0EpIsO/H5+EGAkPGc6rk+V8i04oW/K5xq0"'), 'Font Awesome SRI missing');
assert.ok(indexHtml.includes('chart.js@4.4.8/dist/chart.umd.min.js') && indexHtml.includes('integrity="sha384-T/4KgSWuZEPozpPz7rnnp/5lDSnpY1VPJCojf1S81uTHS1E38qgLfMgVsAeRCWc4"'), 'Chart.js pinned SRI missing');
assert.ok(indexHtml.includes('integrity="sha384-JcnsjUPPylna1s1fvi1u12X5qjY5OL56iySh75FdtrwhO/SWXgMjoVqcKyIIWOLk"'), 'jsPDF SRI missing');
assert.ok(indexHtml.includes('integrity="sha384-fCAW/rDWORTbQXSiB7mOg0QtQ5c+r0f544y6XoKjuVva0nMBlCpNUjiFeG5iMdS3"'), 'jsPDF AutoTable SRI missing');
assert.ok(rulesSrc.includes('match /counters/{counterId}') && rulesSrc.includes("'archived'"), 'firestore.rules must enforce counters & archival');
assert.ok(indexHtml.includes('id="attachments-config-form"') && indexHtml.includes('id="email-config-form"') && indexHtml.includes('id="archive-old-requests-btn"') && indexHtml.includes('id="apply-budget-carryover-btn"'), 'index.html missing v3.14.0 controls');
assert.ok(uiSrc.includes('export function isRequestInApprovalsQueue(') && uiSrc.includes("req.status === 'Qty Consent Pending'"), 'ui.js must include Qty Consent Pending POs in Approvals queue & sidebar badge');
assert.ok(uiSrc.includes("if (sectionId === 'approvals')") && uiSrc.includes("catch (cardErr)"), 'Approvals must re-render on tab switch and isolate per-card errors');
assert.ok(authSrc.includes("runSafe('approvals'"), 'auth.js must isolate renderApprovals from earlier dashboard/budget errors');
assert.ok(actionsSrc.includes("req.status === 'Qty Consent Pending' && isExt && hasPermission(state.userRole, 'override_qty_consent')"), 'actions.js notification click must route GM Qty Consent alerts to Approvals for POs & Service Orders');
assert.ok(indexHtml.includes('id="mobile-menu-open" class="hidden md:flex lg:hidden'), 'Top-left menu button must be hidden on phones (<768px) where bottom-right More exists');
assert.ok(indexHtml.includes('md:pb-28') && indexHtml.includes('id="my-requests-pagination" class="mt-3 md:pr-20"'), 'Pagination and main footer must clear the floating + button');

// v3.15.0 Flexible PO Purchase Units & Over-Purchase GM Approval Routing
const poBoxOver = evaluatePoOrderLineVariance({ approvedQty: 10, approvedUnit: 'Liter', orderedQty: 1, purchaseUnit: 'Box', conversionFactor: 12 });
assert.deepEqual(poBoxOver, {
    approvedUnit: 'Liter', purchaseUnit: 'Box', conversionFactor: 12,
    approvedBaseQty: 10, orderedQty: 1, equivalentBaseQty: 12, deltaBaseQty: 2,
    unitChanged: true, isShortage: false, isOverPurchase: true
});
const poBoxExact = evaluatePoOrderLineVariance({ approvedQty: 10, approvedUnit: 'Liter', orderedQty: 2, purchaseUnit: 'Box', conversionFactor: 5 });
assert.equal(poBoxExact.equivalentBaseQty, 10);
assert.equal(poBoxExact.unitChanged, true);
assert.equal(poBoxExact.isOverPurchase, false);
assert.equal(poBoxExact.isShortage, false);

const poPcsOver = evaluatePoOrderLineVariance({ approvedQty: 10, approvedUnit: 'Liter', orderedQty: 15, purchaseUnit: 'Pcs', conversionFactor: 1 });
assert.equal(poPcsOver.isOverPurchase, true);
assert.equal(poPcsOver.deltaBaseQty, 5);

const poBoxShort = evaluatePoOrderLineVariance({ approvedQty: 10, approvedUnit: 'Liter', orderedQty: 1, purchaseUnit: 'Box', conversionFactor: 5 });
assert.equal(poBoxShort.isShortage, true);
assert.equal(poBoxShort.deltaBaseQty, -5);

const poSameOver = evaluatePoOrderLineVariance({ approvedQty: 10, approvedUnit: 'Liter', orderedQty: 12, purchaseUnit: 'Liter', conversionFactor: 99 });
assert.equal(poSameOver.conversionFactor, 1);
assert.equal(poSameOver.isOverPurchase, true);

assert.ok(uiSrc.includes('order-po-unit-select') && uiSrc.includes('order-po-factor-input'), 'Place Order modal must allow switching purchase unit & conversion factor');
assert.ok(!actionsSrc.includes('cannot exceed approved qty'), 'handleMarkAsOrdered must no longer hard-block over-purchases');
assert.ok(actionsSrc.includes('const requiresGmApproval = evalRes.requiresReapproval || hasOverPurchase;'), 'Over-purchases must route to GM Amendment Pending');

// v3.15.1 Selectable measurement unit on the PO conversion target row
const factorGramToKg = resolveFactorToBaseUnit(500, 'Gram', 'Kg');
assert.equal(factorGramToKg.effectiveFactor, 0.5);
assert.equal(factorGramToKg.factorValue, 500);
assert.equal(factorGramToKg.factorUnit, 'Gram');
assert.equal(factorGramToKg.converted, true);
const factorMlToLiter = resolveFactorToBaseUnit(250, 'ml', 'Liter');
assert.equal(factorMlToLiter.effectiveFactor, 0.25);
assert.equal(factorMlToLiter.converted, true);
const factorSameUnit = resolveFactorToBaseUnit(12, 'Liter', 'Liter');
assert.equal(factorSameUnit.effectiveFactor, 12);
assert.equal(factorSameUnit.converted, false);
const factorKgToGram = resolveFactorToBaseUnit(2, 'Kg', 'Gram');
assert.equal(factorKgToGram.effectiveFactor, 2000);
assert.equal(factorKgToGram.converted, true);
assert.ok(uiSrc.includes('order-po-factor-unit-select') && uiSrc.includes('order-po-factor-unit-custom'), 'Place Order conversion row must expose a selectable measurement unit dropdown and custom input');
const configSrc = fs.readFileSync(path.join(rootDir, 'public', 'js', 'config.js'), 'utf8');
assert.ok(actionsSrc.includes('resolvePoLineSelection(') && configSrc.includes('resolveFactorToBaseUnit('), 'handleMarkAsOrdered must delegate via resolvePoLineSelection, which resolves factorUnit into baseUnit');

// v3.15.2 Mark Unbought PO Line Items as Not Bought (without zeroing prices)
const skippedLine = resolvePoLineSelection({
    item: { name: 'Salt', quantity: 5, originalUnit: 'Kg', baseUnit: 'Kg', price: 120 },
    isBought: false,
    rawOrderedQty: 5,
    purchaseUnit: 'Box',
    rawFactor: 10,
    factorUnit: 'Kg',
    quotedPrice: 0
});
assert.equal(skippedLine.notPurchased, true);
assert.equal(skippedLine.lineEval.orderedQty, 0);
assert.equal(skippedLine.lineEval.equivalentBaseQty, 0);
assert.equal(skippedLine.lineEval.isShortage, true);
assert.equal(skippedLine.lineEval.unitChanged, false);
assert.equal(skippedLine.lineEval.isOverPurchase, false);
assert.equal(skippedLine.unitPrice, 120, 'Unchecked Not Bought item must preserve original reference price for Hold/Restore');
assert.equal(skippedLine.lineTotal, 0, 'Unchecked Not Bought item must contribute 0 to quoted total');

const zeroQtyLine = resolvePoLineSelection({
    item: { name: 'Sugar', quantity: 3, originalUnit: 'Kg', baseUnit: 'Kg', price: 95 },
    isBought: true,
    rawOrderedQty: 0,
    purchaseUnit: 'Kg',
    rawFactor: 1,
    factorUnit: 'Kg',
    quotedPrice: 95
});
assert.equal(zeroQtyLine.notPurchased, true, 'Setting Qty to 0 must also classify the line cleanly as Not Bought');
assert.equal(zeroQtyLine.lineTotal, 0);
assert.equal(zeroQtyLine.unitPrice, 95);

const boughtLine = resolvePoLineSelection({
    item: { name: 'Oil', quantity: 2, originalUnit: 'Liter', baseUnit: 'Liter', price: 200 },
    isBought: true,
    rawOrderedQty: 2,
    purchaseUnit: 'Liter',
    rawFactor: 1,
    factorUnit: 'Liter',
    quotedPrice: 210
});
assert.equal(boughtLine.notPurchased, false);
assert.equal(boughtLine.lineEval.orderedQty, 2);
assert.equal(boughtLine.unitPrice, 210);
assert.equal(boughtLine.lineTotal, 420);

assert.ok(uiSrc.includes('order-po-bought-cb') && uiSrc.includes('order-po-toggle-all-bought'), 'Place Order modal must expose Bought / Not Bought checkboxes');
assert.ok(uiSrc.includes('data-not-bought='), 'Receive Goods modal must visually skip Not Bought lines');
assert.ok(actionsSrc.includes('resolvePoLineSelection(') && actionsSrc.includes('notPurchased: false'), 'actions.js must persist notPurchased and clear it on Hold (Full Qty)');

// v3.16.0 Credit Purchase Visibility & Unpaid Credit Alerts
assert.equal(isCreditPaymentTerm('Cash on Delivery'), false);
assert.equal(isCreditPaymentTerm('Advance Payment'), false);
assert.equal(isCreditPaymentTerm('Petty Cash Reimbursement'), false);
assert.equal(isCreditPaymentTerm('Pay Within 7 Days'), true);
assert.equal(isCreditPaymentTerm('Pay Within 30 Days'), true);
assert.equal(isCreditPaymentTerm('Monthly Credit (End of Month)'), true);
assert.equal(isCreditPaymentTerm('Bank Transfer on Invoice'), true);
assert.equal(isCreditPaymentTerm('Net 30'), true);

const refToday = new Date(2026, 11, 22); // 2026-12-22
const sampleCredits = [
    {
        id: 'po-cr-1', requestNumber: 'PO-2026-0010', requestType: 'Purchase Order', status: 'Received',
        vendorId: 'v-a', supplier: 'Bole Foods', paymentTerms: 'Pay Within 15 Days', paymentDueDate: '2026-12-10',
        totalCost: 5000, paidAmount: 0, isCreditPurchase: true
    },
    {
        id: 'po-cr-2', requestNumber: 'PO-2026-0015', requestType: 'Purchase Order', status: 'Ordered',
        vendorId: 'v-b', supplier: 'Abyssinia Dairy', paymentTerms: 'Monthly Credit (End of Month)', paymentDueDate: '2026-12-31',
        totalCost: 3000, paidAmount: 1000, isCreditPurchase: true
    },
    {
        id: 'po-cr-paid', requestNumber: 'PO-2026-0008', requestType: 'Purchase Order', status: 'Received',
        vendorId: 'v-a', supplier: 'Bole Foods', paymentTerms: 'Pay Within 30 Days',
        totalCost: 2000, paidAmount: 2000, isCreditPurchase: true
    },
    {
        id: 'po-cash', requestNumber: 'PO-2026-0016', requestType: 'Purchase Order', status: 'Ordered',
        vendorId: 'v-a', supplier: 'Bole Foods', paymentTerms: 'Cash on Delivery',
        totalCost: 1500, paidAmount: 0
    }
];
assert.equal(isUnpaidCreditPO(sampleCredits[0], refToday), true);
assert.equal(isUnpaidCreditPO(sampleCredits[1], refToday), true);
assert.equal(isUnpaidCreditPO(sampleCredits[2], refToday), false);
assert.equal(isUnpaidCreditPO(sampleCredits[3], refToday), false);
assert.equal(matchesPaymentStatusFilter(sampleCredits[0], 'CreditUnpaid', refToday), true);
assert.equal(matchesPaymentStatusFilter(sampleCredits[2], 'CreditUnpaid', refToday), false);
assert.equal(matchesPaymentStatusFilter(sampleCredits[2], 'Credit', refToday), true);
assert.equal(matchesPaymentStatusFilter(sampleCredits[3], 'Credit', refToday), false);

const creditSearch = findUnpaidCreditPOs(sampleCredits, {
    excludeRequestId: 'po-new',
    vendorIds: ['v-a'],
    vendorNames: ['Bole Foods'],
    refDate: refToday
});
assert.equal(creditSearch.allUnpaid.length, 2);
assert.equal(creditSearch.sameVendorUnpaid.length, 1);
assert.equal(creditSearch.sameVendorUnpaid[0].ref, 'PO-2026-0010');
assert.equal(creditSearch.sameVendorBalance, 5000);
assert.equal(creditSearch.otherVendorUnpaid.length, 1);
assert.equal(creditSearch.totalUnpaidBalance, 7000);
assert.equal(creditSearch.overdueCount, 1);
assert.equal(creditSearch.overdueBalance, 5000);
assert.equal(creditSearch.allUnpaid[0].isOverdue, true, 'Overdue credit PO must sort first');

const creditAnalytics = computeApPaymentAnalytics(sampleCredits, refToday);
assert.equal(creditAnalytics.creditCount, 3);
assert.equal(creditAnalytics.unpaidCreditCount, 2);
assert.equal(creditAnalytics.unpaidCreditBalance, 7000);

assert.ok(uiSrc.includes('order-po-credit-warning') && uiSrc.includes('renderUnpaidCreditsBanner'), 'ui.js must render live credit warnings and unpaid credits banner');
assert.ok(actionsSrc.includes('findUnpaidCreditPOs(') && actionsSrc.includes("type: 'credit_alert'"), 'actions.js must warn/confirm and alert GM & Finance on credit purchases');
assert.ok(authSrc.includes('unpaidCreditsCache') && authSrc.includes("where('paymentStatus', 'in', ['Unpaid', 'Partially Paid'])"), 'auth.js must keep a bounded live listener for open unpaid credits');
assert.ok(authSrc.includes('legacyCreditsCache') && authSrc.includes('CREDIT_PAYMENT_TERMS_QUERY'), 'auth.js must backfill pre-v3.16.0 credit POs lacking paymentStatus');
assert.ok(Array.isArray(CREDIT_PAYMENT_TERMS_QUERY) && CREDIT_PAYMENT_TERMS_QUERY.length <= 10 && CREDIT_PAYMENT_TERMS_QUERY.includes('Pay Within 30 Days') && CREDIT_PAYMENT_TERMS_QUERY.includes('Net 30'), 'CREDIT_PAYMENT_TERMS_QUERY must stay <= 10 items and include current + legacy credit terms');
assert.ok(uiSrc.includes('(Credit)'), 'Payment terms dropdown must visibly label credit terms');
assert.ok(indexHtml.includes('id="unpaid-credits-banner"') && indexHtml.includes('value="CreditUnpaid"'), 'index.html must expose unpaid credits banner and filter option');

// v3.16.2 Fix Over-Purchase Approval Infinite Loop & Direct Amendment -> Ordered
const stuckItem = {
    name: 'Cooking Oil', quantity: 1, originalRequestedQuantity: 10,
    originalUnit: 'Liter', baseUnit: 'Liter', unit: 'Box',
    conversionFactor: 12, approvedBaseFactor: 1, overPurchased: true, unitChanged: true, price: 1200
};
assert.equal(getEffectiveApprovedBaselineFactor(stuckItem, {}), 1, 'Before GM approval, baseline must remain 1');
assert.equal(getEffectiveApprovedBaselineFactor(stuckItem, { amendmentApprovedAt: '2026-12-25' }), 12, 'Already-approved amendment must rescue stuck baseline to 12');

const promoted = promoteApprovedAmendmentItems([stuckItem]);
assert.equal(promoted[0].approvedBaseFactor, 12);
assert.equal(promoted[0].equivalentBaseQuantity, 12);
assert.equal(promoted[0].overPurchased, false);
assert.equal(promoted[0].unitChanged, false);
assert.equal(promoted[0].originalRequestedQuantity, 10, 'Original requested qty must remain intact for audit');

const reorderedSame = resolvePoLineSelection({
    item: promoted[0], isBought: true, rawOrderedQty: 1, purchaseUnit: 'Box', rawFactor: 12, factorUnit: 'Liter', quotedPrice: 1200
});
assert.equal(reorderedSame.lineEval.isOverPurchase, false, 'Re-opening an approved over-purchase must NOT re-flag as over-purchase');
assert.equal(reorderedSame.lineEval.deltaBaseQty, 0);

const reorderedBackToBase = resolvePoLineSelection({
    item: promoted[0], isBought: true, rawOrderedQty: 12, purchaseUnit: 'Liter', rawFactor: 1, factorUnit: 'Liter', quotedPrice: 100
});
assert.equal(reorderedBackToBase.lineEval.conversionFactor, 1, 'Switching back to baseUnit must use factor 1 (not approvedBaseFactor 12)');
assert.equal(reorderedBackToBase.lineEval.equivalentBaseQty, 12);
assert.equal(reorderedBackToBase.lineEval.isOverPurchase, false);

const reorderedMore = resolvePoLineSelection({
    item: promoted[0], isBought: true, rawOrderedQty: 2, purchaseUnit: 'Box', rawFactor: 12, factorUnit: 'Liter', quotedPrice: 1200
});
assert.equal(reorderedMore.lineEval.isOverPurchase, true, 'Ordering MORE than the newly approved 12 Liter MUST trigger GM approval again');
assert.equal(reorderedMore.lineEval.deltaBaseQty, 12);

assert.ok(actionsSrc.includes('promoteApprovedAmendmentItems(') && actionsSrc.includes("readyToOrderDirectly ? 'Ordered' : newStatus"), 'GM approval of quoted Amendment Pending PO must re-baseline and transition straight to Ordered');
assert.ok(uiSrc.includes('Approve & Place Order'), 'Approvals card must label quoted Amendment Pending PO approval clearly');
assert.ok(rulesSrc.includes("resource.data.status == 'Amendment Pending' && request.resource.data.status == 'Ordered'"), 'firestore.rules must allow GM to move Amendment Pending straight to Ordered');

// v3.17.0 Central Store Restock Budget Isolation & 30 Classified Functional Permissions
assert.equal(isStoreRestockPO({ requestType: 'Purchase Order', department: 'Store', isRestockOrder: true }), true);
assert.equal(isStoreRestockPO({ requestType: 'Purchase Order', department: 'Kitchen', forDepartmentUse: false }), true);
assert.equal(isStoreRestockPO({ requestType: 'Purchase Order', department: 'Kitchen', forDepartmentUse: true, isRestockOrder: false }), false);
assert.equal(isStoreRestockPO({ requestType: 'Requisition', department: 'Store', isRestockOrder: true }), false);

const restockImpact = computeBudgetImpact({
    req: { id: 'po_restock', requestType: 'Purchase Order', department: 'Kitchen', forDepartmentUse: false, totalCost: 5000, createdAt: new Date(2026, 11, 20) },
    budgets: [{ department: 'Kitchen', month: '2026-12', amount: 10000 }],
    requests: [],
    hotelSettings: { budgetExcludeStoreRestock: true }
});
assert.deepEqual(restockImpact, { hasBudget: false, excludedAsStoreRestock: true });

const restockCountedImpact = computeBudgetImpact({
    req: { id: 'po_restock', requestType: 'Purchase Order', department: 'Kitchen', forDepartmentUse: false, totalCost: 5000, createdAt: new Date(2026, 11, 20) },
    budgets: [{ department: 'Kitchen', month: '2026-12', amount: 10000 }],
    requests: [],
    hotelSettings: { budgetExcludeStoreRestock: false }
});
assert.equal(restockCountedImpact.hasBudget, true);
assert.equal(restockCountedImpact.remainingAfter, 5000);

assert.equal(PERMISSION_LEVELS.length, 5);
assert.deepEqual(PERMISSION_LEVELS, ['Basic', 'Operational', 'Supervisory', 'Executive', 'Critical']);
assert.equal(AVAILABLE_PERMISSIONS.length, 32, 'Expected 32 classified functional permissions');
for (const p of AVAILABLE_PERMISSIONS) {
    assert.ok(p.scope === 'UI + DB' || p.scope === 'UI', `Permission ${p.id} must define valid scope`);
}
const newPermIds = [
    'submit_on_behalf_dept',
    'upload_attachments',
    'view_all_low_stock',
    'manage_rtv',
    'archive_requests',
    'manage_departments',
    'manage_roles_permissions'
];
for (const pid of newPermIds) {
    assert.ok(AVAILABLE_PERMISSIONS.some(p => p.id === pid), `Missing v3.17.0 permission ${pid}`);
    assert.ok(DEFAULT_ROLE_PERMISSIONS['System Administrator'].includes(pid), `Admin must hold ${pid}`);
}
for (const dbPerm of ['manage_rtv', 'upload_attachments', 'archive_requests', 'manage_departments', 'manage_roles_permissions']) {
    assert.ok(rulesSrc.includes(`'${dbPerm}'`), `firestore.rules must enforce ${dbPerm}`);
}
assert.ok(uiSrc.includes('perm-level-filters') && uiSrc.includes('catIconClasses') && uiSrc.includes('excludedAsStoreRestock'), 'ui.js must include classified matrix filters, static icons & restock budget badge');
assert.ok(indexHtml.includes('id="setting-budget-exclude-restock"') && indexHtml.includes('id="perm-visible-count"'), 'index.html must include restock budget setting & permissions visible count');
assert.ok(
    actionsSrc.includes('budgetExcludeStoreRestock') &&
    actionsSrc.includes('requestedByDepartment') &&
    actionsSrc.includes("'manage_rtv'") &&
    actionsSrc.includes("'upload_attachments'") &&
    actionsSrc.includes("'archive_requests'") &&
    actionsSrc.includes("'manage_departments'") &&
    actionsSrc.includes("'manage_roles_permissions'"),
    'actions.js must enforce restock normalization & all newly separated permissions'
);

const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
assert.equal(pkgJson.scripts.test, 'node --experimental-vm-modules tests/verify.mjs');

// v3.18.0 Official 5-Voucher Suite (SRV, SIV, PR, PO, GRN) & Branding Helpers
assert.ok(VOUCHER_THEMES.navy && VOUCHER_THEMES.green);
assert.deepEqual(getVoucherPalette('green').primary, [21, 87, 36]);
assert.deepEqual(getVoucherPalette('navy').primary, [26, 54, 93]);
assert.equal(isSafeLogoDataUrl(''), true);
assert.equal(isSafeLogoDataUrl('data:image/png;base64,iVBORw0KGgo='), true);
assert.equal(isSafeLogoDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
assert.equal(isSafeLogoDataUrl('https://evil.example/logo.png'), false);

assert.equal(getDisplayVoucherCode({ id: 'abcdefgh12', requestNumber: 'PO-2026-0042' }, 'GRN'), 'GRN-2026-0042');
assert.equal(getDisplayVoucherCode({ id: 'abcdefgh12', requestNumber: 'PO-2026-0042' }, 'PR'), 'PR-2026-0042');
assert.equal(getDisplayVoucherCode({ id: 'abcdefgh12', requestNumber: 'REQ-2026-0019' }, 'SIV'), 'SIV-2026-0019');
assert.equal(getDisplayVoucherCode({ id: 'abcdefgh12' }, 'PO'), 'PO-ABCDEFGH');

assert.equal(formatItemCode({ id: 'item999', sku: 'KTC-01' }, null), 'KTC-01');
assert.equal(formatItemCode({ id: 'item999', sku: 'KTC-01' }, { itemCode: 'OVR-99' }), 'OVR-99');
assert.equal(formatItemCode({ id: 'item999' }, null), 'ITEM99');
assert.equal(formatItemCode(null, null), '—');

const grnFinExcl = computeGrnFinancials({
    items: [{ quantity: 10, receivedQuantity: 5, price: 200 }],
    discountAmount: 200,
    taxRate: 15,
    taxIncluded: false
});
assert.equal(grnFinExcl.subtotal, 1000);
assert.equal(grnFinExcl.discountAmount, 100);
assert.equal(grnFinExcl.taxAmount, 135);
assert.equal(grnFinExcl.grandTotal, 1035);

const grnFinIncl = computeGrnFinancials({
    items: [{ quantity: 1, receivedQuantity: 1, price: 115 }],
    discountAmount: 0,
    taxRate: 15,
    taxIncluded: true
});
assert.equal(grnFinIncl.subtotal, 115);
assert.equal(grnFinIncl.taxAmount, 15);
assert.equal(grnFinIncl.grandTotal, 115);

for (const fn of ['downloadSrvPdf', 'downloadSivPdf', 'downloadPrPdf', 'downloadPoPdf', 'downloadGrnPdf', 'handleHotelLogoFileSelect', 'handleClearHotelLogo']) {
    assert.ok(actionsSrc.includes(`export function ${fn}(`), `actions.js missing ${fn}`);
}
assert.ok(!actionsSrc.includes('REQUIISITION'), 'PR voucher must not contain REQUIISITION typo');
for (const title of ['STORE REQUISITION VOUCHER (SRV)', 'STORE ISSUE VOUCHER (SIV)', 'PURCHASE REQUISITION VOUCHER (PR)', 'PURCHASE ORDER VOUCHER (PO)', 'STORE GOODS RECEIVING NOTE (GRN)']) {
    assert.ok(actionsSrc.includes(title), `actions.js missing voucher title: ${title}`);
}
for (const id of ['req-purpose', 'setting-hotel-subtitle', 'setting-receiving-store', 'setting-voucher-theme', 'setting-hotel-logo-file']) {
    assert.ok(indexHtml.includes(`id="${id}"`), `index.html missing #${id}`);
}
for (const tok of ['order-po-delivery-terms', 'receive-goods-store', 'item-spec', 'download-srv-pdf-btn', 'download-siv-pdf-btn', 'download-pr-pdf-btn', 'download-po-pdf-btn']) {
    assert.ok(uiSrc.includes(tok), `ui.js missing ${tok}`);
}

// v3.19.0 Flow C — Service & Maintenance Work Orders (TV, Printer, DSTV, Lift, Car) + JCC PDF + Renewals
assert.ok(SERVICE_CATEGORIES.includes('DSTV / TV Subscription') && SERVICE_CATEGORIES.includes('Elevator / Lift Service') && SERVICE_CATEGORIES.includes('Vehicle / Car Service'));
assert.ok(SERVICE_TYPES.includes('Recurring Subscription') && SERVICE_TYPES.includes('Repair / Breakdown'));
assert.ok(SERVICE_STATUSES.includes('Completed'));

const svcDoc = { id: 'svc1', requestType: 'Service Order', department: 'Maintenance', status: 'Completed', totalCost: 8500, serviceCategory: 'Elevator / Lift Service', assetReference: 'Main Lift', nextServiceDue: '2026-12-28', paymentTerms: 'Pay Within 15 Days' };
assert.equal(isServiceRequest(svcDoc), true);
assert.equal(isPurchaseRequest(svcDoc), false, 'Service Order must NEVER be treated as Store Purchase Order');
assert.equal(isExternalOrder(svcDoc), true);
assert.equal(isApTrackablePO(svcDoc), true, 'Completed Service Order must flow into AP tracking');
assert.equal(isStoreRestockPO(svcDoc), false);
assert.equal(formatRequestNumber('service', 2026, 5), 'WO-2026-0005');
assert.equal(getDisplayVoucherCode({ id: 'svc1', requestNumber: 'WO-2026-0005' }, 'JCC'), 'JCC-2026-0005');

const svcAnalytics = computeReportAnalytics([
    svcDoc,
    { id: 'po_a', requestType: 'Purchase Order', department: 'Kitchen', status: 'Received', totalCost: 2000 },
    { id: 'req_a', requestType: 'Requisition', department: 'Kitchen', status: 'Issued', totalCost: 500 }
]);
assert.equal(svcAnalytics.serviceCount, 1);
assert.equal(svcAnalytics.serviceCommittedSpend, 8500);
assert.equal(svcAnalytics.totalCommittedSpend, 11000);
assert.equal(svcAnalytics.completedCount, 3);

const renewals = computeUpcomingServiceRenewals([
    { id: 'r_overdue', requestType: 'Service Order', status: 'Completed', assetReference: 'DSTV #99', serviceCategory: 'DSTV / TV Subscription', nextServiceDue: '2026-12-18' },
    { id: 'r_soon', requestType: 'Service Order', status: 'Completed', assetReference: 'Main Lift', serviceCategory: 'Elevator / Lift Service', nextServiceDue: '2027-01-05' },
    { id: 'r_far', requestType: 'Service Order', status: 'Completed', assetReference: 'Van AA-2-100', serviceCategory: 'Vehicle / Car Service', nextServiceDue: '2027-06-01' },
    { id: 'r_cancelled', requestType: 'Service Order', status: 'Cancelled', assetReference: 'Old TV', serviceCategory: 'TV / Electronics Maintenance', nextServiceDue: '2026-12-20' }
], { withinDays: 30, refDate: new Date(2026, 11, 23) });
assert.deepEqual(renewals.map(r => r.id), ['r_overdue', 'r_soon']);
assert.equal(renewals[0].isOverdue, true);
assert.equal(renewals[1].isOverdue, false);

const svcDraft = buildDuplicateRequestDraft(svcDoc, { currentUserDepartment: 'Maintenance', canOverrideDept: false });
assert.equal(svcDraft.requestType, 'Service Order');
assert.equal(svcDraft.assetReference, 'Main Lift');
assert.equal(svcDraft.serviceCategory, 'Elevator / Lift Service');

assert.ok(AVAILABLE_PERMISSIONS.some(p => p.id === 'complete_service_orders'), 'Missing complete_service_orders permission');
assert.ok(rulesSrc.includes('isServiceDoc(') && rulesSrc.includes("'complete_service_orders'") && rulesSrc.includes("'WO'"), 'firestore.rules must enforce Flow C Service Orders & WO counter');
assert.ok(actionsSrc.includes('export async function handleCompleteServiceSubmit(') && actionsSrc.includes('export function downloadWoPdf(') && actionsSrc.includes('export function downloadJccPdf('), 'actions.js must export Service completion & WO/JCC PDF generators');
assert.ok(indexHtml.includes('id="req-type-service"') && indexHtml.includes('id="complete-service-modal"') && indexHtml.includes('id="service-renewals-banner"'), 'index.html missing Flow C Service UI');

// v3.20.0 Manageable Service Categories & Service Catalog CRUD (Vendor, Cycle, Cost & Inclusions)
assert.deepEqual(SERVICE_BILLING_CYCLES, ['One-Time', 'Monthly', 'Quarterly', 'Semi-Annual', 'Annual']);
assert.ok(BACKUP_COLLECTIONS.includes('service_catalog'), 'BACKUP_COLLECTIONS must include service_catalog');
const catDraft = buildServiceRequestDraftFromCatalog({
    name: 'Main Passenger Lift Quarterly AMC',
    category: 'Elevator / Lift Service',
    serviceType: 'Annual / Quarterly Contract',
    assetReference: 'Main Lift #1',
    billingCycle: 'Monthly',
    vendorId: 'v-kone',
    vendorName: 'Kone Lifts Ethiopia',
    defaultCost: 15000,
    paymentTerms: 'Pay Within 30 Days',
    inclusions: 'Lubrication, safety sensor check, 24/7 emergency callout'
});
assert.equal(catDraft.requestType, 'Service Order');
assert.equal(catDraft.unit, 'Month');
assert.equal(catDraft.vendorId, 'v-kone');
assert.equal(catDraft.supplier, 'Kone Lifts Ethiopia');
assert.equal(catDraft.price, 15000);
assert.equal(catDraft.priceUnknown, false);
assert.ok(catDraft.specification.includes('Lubrication'));
const unpricedDraft = buildServiceRequestDraftFromCatalog({ name: 'TV Fix', defaultCost: 0 });
assert.equal(unpricedDraft.priceUnknown, true);

assert.ok(AVAILABLE_PERMISSIONS.some(p => p.id === 'manage_services'), 'Missing manage_services permission');
assert.ok(rulesSrc.includes('match /service_catalog/{itemId}') && rulesSrc.includes("settingId == 'service_categories'") && rulesSrc.includes("'manage_services'"), 'firestore.rules must enforce service_catalog & service_categories');
assert.ok(!rulesSrc.includes('function isExternalDoc('), 'Unused isExternalDoc warning should be removed');
assert.ok(indexHtml.includes('id="services"') && indexHtml.includes('id="add-service-category-form"') && indexHtml.includes('id="service-item-modal"') && indexHtml.includes('id="req-service-catalog-select"'), 'index.html missing Service Catalog CRUD UI');
assert.ok(actionsSrc.includes('handleAddServiceCategory') && actionsSrc.includes('handleRenameServiceCategorySubmit') && actionsSrc.includes('handleDeleteServiceCategory') && actionsSrc.includes('handleSaveServiceItem') && actionsSrc.includes('handleDeleteServiceItem'), 'actions.js missing Service Catalog CRUD handlers');
assert.ok(uiSrc.includes('Service / Maintenance (No Store Stock)') && uiSrc.includes('Service Quote Amendment Approval') && uiSrc.includes("requestType: isSvc ? 'Service Order' : (isPo ? 'Purchase Order' : 'Requisition')"), 'ui.js Approvals & budget hint must label Service Orders distinctly from Dept Requisitions');

// v3.21.0 Tier 1 — Financial & Governance Suite (WHT, 3-Quote RFQ, Asset Lifetime Cost Ledger, Immutable audit_logs)
assert.equal(computeWhtAmount(1150, 2, { taxRate: 15 }), 20, '2% WHT on 1150 (15% VAT incl -> 1000 base) must equal 20');
assert.equal(computeWhtAmount(1000, 2, { taxRate: 0 }), 20, '2% WHT on 1000 pre-VAT must equal 20');
assert.equal(computeWhtAmount(1000, 0, { taxRate: 15 }), 0);

const whtSummary = computePaymentSummary({
    id: 'po-wht', requestType: 'Purchase Order', status: 'Received',
    totalCost: 1150, taxRate: 15, whtRate: 2, creditNoteTotal: 100, paidAmount: 500
});
assert.equal(whtSummary.whtAmount, 20);
assert.equal(whtSummary.netPayable, 1030, 'Net payable = 1150 - 100 RTV - 20 WHT = 1030');
assert.equal(whtSummary.balanceDue, 530);
assert.equal(whtSummary.paymentStatus, 'Partially Paid');

const rfqMissing = evaluateRfqCompliance({ requestType: 'Purchase Order', totalCost: 30000, rfqQuotes: [{ vendorName: 'A', totalPrice: 30000 }] }, 25000);
assert.equal(rfqMissing.required, true);
assert.equal(rfqMissing.isCompliant, false);
const rfqOk = evaluateRfqCompliance({
    requestType: 'Purchase Order', totalCost: 30000,
    rfqQuotes: [{ vendorName: 'A', totalPrice: 30000, selected: true }, { vendorName: 'B', totalPrice: 32000 }]
}, 25000);
assert.equal(rfqOk.isCompliant, true);
assert.equal(rfqOk.winnerQuote?.vendorName, 'A');
assert.equal(rfqOk.lowestQuote?.vendorName, 'A');
const rfqBelow = evaluateRfqCompliance({ requestType: 'Purchase Order', totalCost: 5000, rfqQuotes: [] }, 25000);
assert.equal(rfqBelow.required, false);
assert.equal(rfqBelow.isCompliant, true);

const assetStats = computeAssetLifetimeStats([
    { requestType: 'Service Order', status: 'Completed', totalCost: 4000, completionDate: '2026-10-01', nextMileage: '40,000 km', nextServiceDue: '2027-01-01' },
    { requestType: 'Service Order', status: 'Ordered', totalCost: 2000, currentMileage: '45,000 km', nextServiceDue: '2027-04-01' },
    { requestType: 'Service Order', status: 'Cancelled', totalCost: 9999 },
    { requestType: 'Purchase Order', status: 'Received', totalCost: 500 }
]);
assert.equal(assetStats.totalOrders, 2);
assert.equal(assetStats.completedCount, 1);
assert.equal(assetStats.totalSpend, 6000);
assert.equal(assetStats.avgCost, 3000);
assert.equal(assetStats.nextServiceDue, '2027-04-01');

assert.ok(BACKUP_COLLECTIONS.includes('audit_logs'), 'BACKUP_COLLECTIONS must include audit_logs');
assert.ok(rulesSrc.includes('match /audit_logs/{logId}') && rulesSrc.includes('allow update, delete: if false;'), 'firestore.rules must make audit_logs append-only & immutable');
assert.ok(rulesSrc.includes("'rfqQuotes'"), 'firestore.rules must allow RFQ updates on external orders');
assert.ok(indexHtml.includes('id="setting-default-wht"') && indexHtml.includes('id="setting-rfq-threshold"') && indexHtml.includes('id="audit-logs-card"') && indexHtml.includes('id="rfq-modal"') && indexHtml.includes('id="asset-history-modal"'), 'index.html missing Tier 1 v3.21.0 UI elements');
assert.ok(actionsSrc.includes('export async function writeAuditLog(') && actionsSrc.includes('export async function handleSaveRfqQuotes(') && actionsSrc.includes('export function downloadRfqPdf(') && actionsSrc.includes('export async function handleOpenAssetHistory(') && actionsSrc.includes('export async function handleLoadAuditLogs('), 'actions.js missing Tier 1 v3.21.0 handlers');
assert.ok(uiSrc.includes('order-po-wht-rate') && uiSrc.includes('view-asset-history-btn') && uiSrc.includes('open-rfq-modal-btn') && uiSrc.includes('renderAuditLogsTable'), 'ui.js missing Tier 1 v3.21.0 UI hooks');

// v3.22.0 Tier 2 — Store, Kitchen & F&B Control (Expiry/FEFO, RSN, Waste/Staff-Meal, Multi-Store STV)
const mergedBatches = mergeInventoryBatches(
    [{ batchNo: 'B2', expiryDate: '2027-02-01', qty: 4 }],
    { batchNo: 'B1', expiryDate: '2026-12-28', qty: 6 }
);
assert.equal(mergedBatches.length, 2);
assert.equal(mergedBatches[0].batchNo, 'B1', 'Batches must sort FEFO (earliest expiry first)');
const mergedSame = mergeInventoryBatches(mergedBatches, { batchNo: 'B1', expiryDate: '2026-12-28', qty: 3 });
assert.equal(mergedSame[0].qty, 9);

const expiring = computeExpiringBatches([
    { id: 'i1', name: 'Milk', unit: 'Liter', batches: [{ batchNo: 'M1', expiryDate: '2026-12-20', qty: 2 }, { batchNo: 'M2', expiryDate: '2027-01-10', qty: 5 }, { batchNo: 'M3', expiryDate: '2027-06-01', qty: 10 }] }
], { withinDays: 30, refDate: new Date(2026, 11, 23) });
assert.deepEqual(expiring.map(e => e.batchNo), ['M1', 'M2']);
assert.equal(expiring[0].isExpired, true);
assert.equal(expiring[1].isExpired, false);

const wasteSum = computeWasteSummary([
    { type: 'OUT', entryKind: 'WASTE', wasteReason: 'Expired', quantity: 2, unitPrice: 100 },
    { type: 'OUT', entryKind: 'WASTE', wasteReason: 'Staff Meal', quantity: 5, wasteValue: 350 },
    { type: 'OUT', quantity: 10, unitPrice: 50 }
]);
assert.equal(wasteSum.totalCount, 2);
assert.equal(wasteSum.totalValue, 550);
assert.equal(wasteSum.byReason['Expired'].value, 200);
assert.equal(wasteSum.byReason['Staff Meal'].value, 350);

const rsnBudgetMap = computeMonthlyBudgetSpendMap([
    { id: 'r1', requestType: 'Requisition', department: 'Kitchen', status: 'Issued', totalCost: 1000, returnedToStoreTotal: 250, createdAt: new Date(2026, 11, 10) }
], { budgetIncludeRequisitions: true });
assert.equal(rsnBudgetMap.get('2026-12::Kitchen'), 750, 'RSN returns must credit back department monthly budget spend');

const xferOk = computeLocationStockAfterTransfer({}, 20, 'Central Store', 'Kitchen Store', 8, 'Central Store');
assert.equal(xferOk.valid, true);
assert.equal(xferOk.stockByLocation['Central Store'], 12);
assert.equal(xferOk.stockByLocation['Kitchen Store'], 8);
const xferFail = computeLocationStockAfterTransfer(xferOk.stockByLocation, 20, 'Kitchen Store', 'Bar Store', 10, 'Central Store');
assert.equal(xferFail.valid, false);
assert.equal(formatRequestNumber('STV', 2026, 7), 'STV-2026-0007');
assert.equal(getDisplayVoucherCode({ id: 'abc', requestNumber: 'RSN-2026-0003' }, 'RSN'), 'RSN-2026-0003');
assert.ok(BACKUP_COLLECTIONS.includes('store_transfers'), 'BACKUP_COLLECTIONS must include store_transfers');
assert.ok(rulesSrc.includes('match /store_transfers/{transferId}') && rulesSrc.includes("'returnedToStoreTotal'") && rulesSrc.includes("'STV'"), 'firestore.rules must enforce store_transfers, RSN & STV counter');
assert.ok(indexHtml.includes('id="expiring-batches-banner"') && indexHtml.includes('id="waste-modal"') && indexHtml.includes('id="transfer-modal"') && indexHtml.includes('id="rsn-modal"') && indexHtml.includes('id="setting-store-locations"'), 'index.html missing Tier 2 v3.22.0 elements');
assert.ok(actionsSrc.includes('export async function handleReturnToStoreSubmit(') && actionsSrc.includes('export async function handleWasteLogSubmit(') && actionsSrc.includes('export async function handleStoreTransferSubmit(') && actionsSrc.includes('export function downloadStvPdf(') && actionsSrc.includes('export function downloadRsnPdf('), 'actions.js missing Tier 2 v3.22.0 handlers');

// v3.23.0 Tier 3 — Tiered Approvals, Vendor Scorecard, QR Verification & Shelf Labels, Ethiopian Calendar & EN|አማ
assert.ok(ACTIVE_WORKFLOW_STATUSES.includes('MD Approval Pending'), 'ACTIVE_WORKFLOW_STATUSES must include MD Approval Pending');
assert.equal(needsMdSecondStageApproval({ requestType: 'Purchase Order', totalCost: 60000 }, 50000), true);
assert.equal(needsMdSecondStageApproval({ requestType: 'Purchase Order', totalCost: 40000 }, 50000), false);
assert.equal(needsMdSecondStageApproval({ requestType: 'Purchase Order', totalCost: 90000 }, 0), false);
assert.equal(needsMdSecondStageApproval({ requestType: 'Requisition', totalCost: 90000 }, 10000), false);

const sc = computeVendorScorecard([
    {
        requestType: 'Purchase Order', status: 'Received', vendorId: 'v1', supplier: 'Bole Foods',
        orderedAt: new Date(2026, 11, 1), lastReceivedAt: new Date(2026, 11, 3), expectedDeliveryDate: '2026-12-05',
        estimatedTotalCost: 1000, actualTotalCost: 1000, totalCost: 1000,
        items: [{ receivedQuantity: 100, damagedQuantity: 0, returnedQuantity: 0 }]
    },
    {
        requestType: 'Purchase Order', status: 'Received', vendorId: 'v1', supplier: 'Bole Foods',
        orderedAt: new Date(2026, 11, 10), lastReceivedAt: new Date(2026, 11, 15), expectedDeliveryDate: '2026-12-12',
        estimatedTotalCost: 1000, actualTotalCost: 1100, totalCost: 1100,
        items: [{ receivedQuantity: 100, damagedQuantity: 10, returnedQuantity: 0 }]
    }
], 'v1');
assert.equal(sc.orderCount, 2);
assert.equal(sc.onTimePct, 50);
assert.equal(sc.rejectionPct, 5);
assert.equal(sc.priceVariancePct, 5);
assert.equal(sc.avgLeadDays, 3.5);
assert.ok(sc.score >= 70 && sc.score <= 76, `Expected composite vendor score ~73, got ${sc.score}`);

assert.deepEqual(
    { y: gregorianToEthiopian('2026-09-11').year, m: gregorianToEthiopian('2026-09-11').monthName, d: gregorianToEthiopian('2026-09-11').day },
    { y: 2019, m: 'Meskerem', d: 1 }
);
assert.deepEqual(
    { y: gregorianToEthiopian('2027-09-12').year, m: gregorianToEthiopian('2027-09-12').monthName, d: gregorianToEthiopian('2027-09-12').day },
    { y: 2020, m: 'Meskerem', d: 1 }
);
assert.deepEqual(
    { y: gregorianToEthiopian('2026-09-10').year, m: gregorianToEthiopian('2026-09-10').monthName, d: gregorianToEthiopian('2026-09-10').day },
    { y: 2018, m: 'Pagume', d: 5 }
);
assert.deepEqual(
    { y: gregorianToEthiopian('2023-09-11').year, m: gregorianToEthiopian('2023-09-11').monthName, d: gregorianToEthiopian('2023-09-11').day },
    { y: 2015, m: 'Pagume', d: 6 }
);
assert.ok(formatEthiopianDate('2026-09-11', { lang: 'am' }).includes('መስከረም 1, 2019'));
assert.equal(t('approvals', 'am'), I18N_DICT.am.approvals);
assert.equal(t('dashboard', 'en'), 'Dashboard');
assert.equal(buildVerifyQrUrl('PO-2026-0001', 'ref'), 'https://purchase-70a3f.web.app/?ref=PO-2026-0001');

assert.ok(rulesSrc.includes("'MD Approval Pending'"), 'firestore.rules must enforce MD Approval Pending dual sign-off');
assert.ok(indexHtml.includes('qrcode-generator/1.4.4/qrcode.min.js') && indexHtml.includes('sha384-mZT2gIty7ZDdOGkxfP6joZcYdMW1Jvj9dRlfpTmaJAKKXTqzygtB22k7FLe+KZC1'), 'index.html must load qrcode-generator 1.4.4 with verified SHA-384 SRI');
assert.ok(indexHtml.includes('id="lang-toggle-btn"') && indexHtml.includes('id="print-shelf-labels-btn"') && indexHtml.includes('id="setting-approval-tier1"') && indexHtml.includes('id="setting-show-ec-dates"'), 'index.html missing Tier 3 v3.23.0 UI controls');
assert.ok(actionsSrc.includes('export function generateQrDataUrl(') && actionsSrc.includes('export function downloadShelfLabelsPdf('), 'actions.js missing QR helpers');
assert.ok(uiSrc.includes('export function applyLanguagePreference(') && uiSrc.includes('computeVendorScorecard('), 'ui.js missing i18n toggle or vendor scorecard');

// v3.23.1 Mobile Place Order Stability & Auto-Opening QR Deep-Link Verification
assert.deepEqual(parseVoucherRefCandidates('GRN-2026-0005'), ['GRN-2026-0005', 'PO-2026-0005']);
assert.deepEqual(parseVoucherRefCandidates('SIV-2026-0010'), ['SIV-2026-0010', 'REQ-2026-0010']);
assert.deepEqual(parseVoucherRefCandidates('JCC-2026-0002'), ['JCC-2026-0002', 'WO-2026-0002']);
assert.ok(parseVoucherRefCandidates('RSN-2026-0003').includes('PO-2026-0003') && parseVoucherRefCandidates('RSN-2026-0003').includes('REQ-2026-0003'));
const cssSrc = fs.readFileSync(path.join(rootDir, 'public', 'css', 'styles.css'), 'utf8');
assert.ok(cssSrc.includes('order-po-shell') && cssSrc.includes('order-po-items-table') && cssSrc.includes('order-po-scroll-body'), 'styles.css must contain mobile Place Order single-scroll & stacked card layout rules');
assert.ok(uiSrc.includes('order-po-shell') && uiSrc.includes('order-po-scroll-body') && uiSrc.includes('Verified Authentic Live Record'), 'ui.js must expose mobile Place Order shell & QR verified banner');
assert.ok(authSrc.includes('resolvePendingQrDeepLink') && authSrc.includes('parseVoucherRefCandidates'), 'auth.js must auto-open QR-scanned voucher/SKU after login');

// v3.23.3 Restore Original Glassy Modal Look + Mobile Scroll Lock + Live Permission Banner Refresh
assert.ok(
    cssSrc.includes('body.modal-open') &&
    !cssSrc.includes('backdrop-filter: none !important;') &&
    cssSrc.includes('backdrop-filter: blur(16px) saturate(180%);') &&
    cssSrc.includes('overscroll-behavior: contain;') &&
    cssSrc.includes('table.mobile-cards-vendors tbody td:nth-child(9)'),
    'styles.css must lock background scroll, keep original glassy modal blur, contain overscroll, and align Vendors mobile card col 9'
);
assert.ok(appSrc.includes('MutationObserver') && appSrc.includes("classList.toggle('modal-open'"), 'app.js must lock background scroll automatically via MutationObserver when any modal opens');
assert.ok(
    authSrc.includes('renderUnpaidCreditsBanner(state.allRequestsCache);') &&
    authSrc.includes('renderServiceRenewalsBanner(state.allRequestsCache);') &&
    authSrc.includes('renderExpiringBatchesBanner(state.inventoryItemsCache);'),
    'auth.js must refresh Dashboard alert banners when permissions update'
);
// v3.23.4 Unified Dashboard Unpaid Payable Banner (Credit + Non-Credit COD/Advance) & Date-Range Sync
const payableTestSet = [
    { id: 'c1', requestType: 'Purchase Order', status: 'Ordered', paymentTerms: 'Pay Within 30 Days', totalCost: 5000, paidAmount: 0, paymentDueDate: '2026-12-20' },
    { id: 'nc1', requestType: 'Purchase Order', status: 'Received', paymentTerms: 'Cash on Delivery', totalCost: 1200, paidAmount: 0, paymentDueDate: '2026-12-28' },
    { id: 'nc2', requestType: 'Service Order', status: 'Completed', paymentTerms: 'Advance Payment', totalCost: 800, paidAmount: 300, paymentDueDate: '2026-12-18' },
    { id: 'p1', requestType: 'Purchase Order', status: 'Received', paymentTerms: 'Cash on Delivery', totalCost: 900, paidAmount: 900 },
    { id: 'pend1', requestType: 'Purchase Order', status: 'Pending', paymentTerms: 'Cash on Delivery', totalCost: 500, paidAmount: 0 },
    { id: 'req1', requestType: 'Requisition', status: 'Issued', totalCost: 300 }
];
const payables = findUnpaidPayablePOs(payableTestSet, { refDate: new Date(2026, 11, 26) });
assert.equal(payables.allUnpaid.length, 3, 'Must match Reports AP unpaid/partial count (credit + non-credit)');
assert.equal(payables.creditUnpaid.length, 1);
assert.equal(payables.creditUnpaid[0].id, 'c1');
assert.equal(payables.nonCreditUnpaid.length, 2);
assert.equal(payables.creditUnpaidBalance, 5000);
assert.equal(payables.nonCreditUnpaidBalance, 1700);
assert.equal(payables.totalUnpaidBalance, 6700);
assert.equal(payables.creditOverdueCount, 1);
assert.equal(payables.nonCreditOverdueCount, 1);
assert.equal(payables.overdueCount, 2);
assert.equal(payables.overdueBalance, 5500);
assert.ok(uiSrc.includes('findUnpaidPayablePOs(requests)') && uiSrc.includes('Other Unpaid POs / Services (Cash on Delivery / Advance / Petty Cash)'), 'ui.js must display both credit and non-credit unpaid orders on Dashboard banner');
assert.ok(actionsSrc.includes('populateReportFilters(state.allUsersCache, state.reportsRangeCache);\n        applyReportFilters();\n        renderUnpaidCreditsBanner(state.allRequestsCache);') || (actionsSrc.match(/renderUnpaidCreditsBanner\(state\.allRequestsCache\)/g) || []).length >= 9, 'actions.js must refresh Dashboard unpaid banner across order, receive, complete, RTV, payment & date-range loaders');
// v3.23.5 Dark Mode High-Contrast Fix (Light Mode untouched)
assert.ok(
    indexHtml.includes("750: '#334155'") &&
    cssSrc.includes('html.dark .text-gray-900:not(.bg-amber-400)') &&
    cssSrc.includes('html.dark .text-gray-800') &&
    cssSrc.includes('html.dark .text-gray-600') &&
    cssSrc.includes('html.dark .modal > div') &&
    cssSrc.includes('html.dark #approvals .approval-item-row'),
    'Dark mode must define Tailwind gray-750, high-contrast dark text, dark glassy modal shell, and dark approval card headers/items'
);
// v3.24.0 Dynamic Custom & Department Role Columns (replace 'User' with departments + add/remove roles + migrate staff)
assert.equal(isProtectedSystemRole('System Administrator'), true);
assert.equal(isProtectedSystemRole('Kitchen'), false);
assert.equal(buildShortRoleLabel('System Administrator'), 'Admin');
assert.equal(buildShortRoleLabel('Information Technology'), 'IT');
assert.equal(buildShortRoleLabel('Food&Beverage'), 'F&B');
assert.equal(buildShortRoleLabel('Head Chef'), 'Head Chef');

const customRoleList = resolveActiveRoles(['Kitchen', 'kitchen', 'System Administrator', 'Store', 'Head Chef']);
assert.deepEqual(customRoleList, ['Kitchen', 'Storekeeper', 'Head Chef', 'System Administrator']);

const replaced = buildDepartmentRolesReplacement({
    currentRoles: ROLES,
    departments: ['Store', 'Purchasing', 'Housekeeping', 'Kitchen', 'Food&Beverage', 'Finance'],
    currentPermissions: {
        User: ['create_request', 'view_vendors'],
        Purchasing: ['create_request', 'place_purchase_orders'],
        Storekeeper: ['create_request', 'manage_inventory']
    }
});
assert.ok(!replaced.roles.includes('User'), 'Replaced role list must drop generic User');
assert.ok(replaced.roles.includes('Housekeeping') && replaced.roles.includes('Kitchen') && replaced.roles.includes('Food&Beverage') && replaced.roles.includes('Finance'));
assert.ok(replaced.roles.includes('Purchasing') && replaced.roles.includes('Storekeeper'));
assert.equal(replaced.roles[replaced.roles.length - 1], 'System Administrator', 'System Administrator must remain last');
assert.deepEqual(replaced.permissions['Kitchen'], ['create_request', 'view_vendors'], 'Department roles must inherit User permissions');
assert.deepEqual(replaced.permissions['User'], ['create_request', 'view_vendors'], 'Legacy User fallback permissions must be preserved until staff migration');
assert.equal(replaced.permissions['System Administrator'].length, AVAILABLE_PERMISSIONS.length);

assert.ok(rulesSrc.includes("settingId == 'permissions' || settingId == 'roles'"), 'firestore.rules must gate settings/roles with manage_roles_permissions');
assert.ok(indexHtml.includes('id="add-role-form"') && indexHtml.includes('id="replace-user-with-depts-btn"') && indexHtml.includes('id="migrate-user-staff-btn"') && indexHtml.includes('id="permissions-matrix-thead"'), 'index.html missing dynamic role manager UI');
assert.ok(uiSrc.includes('export function getActiveRoles(') && uiSrc.includes('export function refreshRoleSelects(') && uiSrc.includes('remove-role-btn'), 'ui.js must render dynamic role columns & dropdowns');
assert.ok(actionsSrc.includes('export async function handleAddRole(') && actionsSrc.includes('export function handleRemoveRole(') && actionsSrc.includes('export function handleReplaceUserWithDepartments(') && actionsSrc.includes('export function handleMigrateUserStaffToDepartments('), 'actions.js missing dynamic role management handlers');
assert.ok(authSrc.includes("'settings', 'roles'") && authSrc.includes('state.rolesCache'), 'auth.js must preload and listen to settings/roles');
// v3.24.1 Mobile & PC Friendly Permissions GUI (Single Role Focus switches + Enhanced Sticky Matrix + Unsaved Badge)
assert.ok(
    indexHtml.includes('id="perm-view-toggle"') &&
    indexHtml.includes('id="perm-focus-panel"') &&
    indexHtml.includes('id="perm-unsaved-badge"') &&
    cssSrc.includes('.perm-switch-track') &&
    cssSrc.includes('.perm-matrix-table tbody td.sticky') &&
    uiSrc.includes('export function setPermissionsViewMode(') &&
    uiSrc.includes('export function clearPermissionsDirtyState(') &&
    uiSrc.includes('perm-focus-copy-btn'),
    'Permissions GUI must provide Single Role Focus toggle switches, Copy From, sticky matrix, and unsaved indicator'
);
// v3.24.2 Fix Permissions GUI wiggle & floating mid-screen Reset bar
assert.ok(
    !indexHtml.includes('sticky bottom-0 z-20 bg-white/95') &&
    indexHtml.includes('overscroll-x-contain') &&
    cssSrc.includes('overscroll-behavior-x: contain;') &&
    !uiSrc.includes('perm-role-pills-scroll') &&
    uiSrc.includes('aria-label="Previous role"') &&
    uiSrc.includes('aria-label="Next role"'),
    'Permissions GUI must not float Reset bar mid-screen, must contain horizontal scroll, and must use Prev/Next role picker without wiggling pill overflow'
);
// v3.25.0 Styled 8-Sheet Excel (.xlsx) Executive Report Export (ExcelJS + verified SRI + clean numeric CSV fallback)
assert.equal(safeExcelText('=SUM(A1)'), "'=SUM(A1)");
assert.equal(safeExcelText('-500.25'), '-500.25');
const xlSet = buildExcelReportDataset([
    {
        id: 'po-xl', requestNumber: 'PO-2026-0001', requestType: 'Purchase Order', department: 'Kitchen',
        status: 'Received', paymentTerms: 'Pay Within 30 Days', isCreditPurchase: true, supplier: 'Bole Foods',
        totalCost: 2300, estimatedTotalCost: 2000, subtotalCost: 2000, taxAmount: 300, paidAmount: 500, paymentDueDate: '2026-12-20',
        createdAt: new Date(2026, 11, 5), createdBy: 'u1', priority: 'High',
        items: [
            { name: 'Sugar', unit: 'Kg', quantity: 10, originalRequestedQuantity: 10, receivedQuantity: 10, price: 150 },
            { name: 'Salt', unit: 'Kg', quantity: 5, originalRequestedQuantity: 5, notPurchased: true, price: 50 }
        ]
    },
    {
        id: 'req-xl', requestNumber: 'REQ-2026-0002', requestType: 'Requisition', department: 'Housekeeping',
        status: 'Issued', totalCost: 800, returnedToStoreTotal: 200, createdAt: new Date(2026, 11, 6), priority: 'Normal',
        items: [{ name: 'Soap', unit: 'Pcs', quantity: 20, issuedQuantity: 20, price: 40 }]
    },
    {
        id: 'wo-xl', requestNumber: 'WO-2026-0003', requestType: 'Service Order', department: 'Maintenance',
        status: 'Completed', serviceCategory: 'Elevator / Lift Service', assetReference: 'Main Lift',
        paymentTerms: 'Cash on Delivery', supplier: 'Kone Lifts', totalCost: 15000, paidAmount: 15000,
        createdAt: new Date(2026, 11, 10), priority: 'Urgent',
        items: [{ name: 'Quarterly AMC', unit: 'Service', quantity: 1, price: 15000 }]
    }
], { users: [{ id: 'u1', email: 'chef@hotel.com' }], refDate: new Date(2026, 11, 26) });
assert.equal(xlSet.poRows.length, 1);
assert.equal(xlSet.reqRows.length, 1);
assert.equal(xlSet.svcRows.length, 1);
assert.equal(xlSet.reqRows[0].netDeptCharge, 600);
assert.equal(xlSet.apRows.length, 2);
assert.equal(xlSet.apRows[0].paymentStatus, 'OVERDUE', 'AP sheet must sort Overdue credit PO first');
assert.equal(xlSet.apRows[1].paymentStatus, 'Paid');
assert.equal(xlSet.lineItemRows.length, 4);
assert.equal(xlSet.lineItemRows.find(l => l.itemName === 'Salt').itemState, 'NOT BOUGHT');
assert.equal(xlSet.lineItemRows.find(l => l.itemName === 'Salt').lineTotal, 0);
assert.ok(indexHtml.includes('exceljs/4.4.0/exceljs.min.js') && indexHtml.includes('sha384-Pqp51FUN2/qzfxZxBCtF0stpc9ONI6MYZpVqmo8m20SoaQCzf+arZvACkLkirlPz'), 'index.html must load ExcelJS 4.4.0 with verified SHA-384 SRI');
assert.ok(actionsSrc.includes('buildExcelReportDataset(') && actionsSrc.includes("'Purchase Orders (PO)'") && actionsSrc.includes("'AP & Unpaid Credits'") && actionsSrc.includes("'All Line Items'"), 'actions.js must export classified 8-sheet Excel workbook');
console.log('✓ ALL unit, RBAC, security, voucher, Flow C, Tier 1–3, QR, glassy modal, dark mode, dynamic roles & 8-sheet Excel checks passed (v3.25.0)');
