/**
 * Firebase configuration and application constants.
 * Update Firebase config here when switching projects.
 */

export const firebaseConfig = {
    apiKey: "AIzaSyALxflk2uNARnqrddDclLjeYCZ8R9Qu99o",
    authDomain: "purchase-70a3f.firebaseapp.com",
    projectId: "purchase-70a3f",
    storageBucket: "purchase-70a3f.appspot.com",
    messagingSenderId: "595940536898",
    appId: "1:595940536898:web:54e8ac8e303a67d623f3db",
    measurementId: "G-CFWNPLZ72X"
};

/** All hotel departments */
export const DEPARTMENTS = [
    'Store', 'Purchasing', 'Housekeeping', 'Kitchen', 'Maintenance', 'Front Desk', 'Management',
    'Information Technology', 'Food&Beverage', 'SPA', 'Security', 'Finance', 'Other'
];

/** Inventory item categories */
export const INVENTORY_CATEGORIES = [
    'Store', 'Housekeeping', 'Kitchen', 'Maintenance', 'Office',
    'Information Technology', 'Food&Beverage', 'SPA', 'Security', 'Finance', 'Other'
];

/** User roles */
export const ROLES = ['User', 'Purchasing', 'Storekeeper', 'Finance Manager', 'General Manager', 'System Administrator'];

/** Request / Order types */
export const REQUEST_TYPES = {
    REQUISITION: 'requisition',
    PURCHASE: 'purchase',
    SERVICE: 'service'
};

/** Default Service & Maintenance categories (Flow C — customizable in Firestore settings/service_categories) */
export const SERVICE_CATEGORIES = [
    'TV / Electronics Maintenance',
    'IT / Printer Service',
    'DSTV / TV Subscription',
    'Elevator / Lift Service',
    'Vehicle / Car Service',
    'HVAC / Plumbing / Electrical',
    'Generator / Power',
    'Other Service Contract'
];

/** Billing / recurrence cycles for Service Catalog items */
export const SERVICE_BILLING_CYCLES = ['One-Time', 'Monthly', 'Quarterly', 'Semi-Annual', 'Annual'];

/** Builds an auto-fill draft from a saved Service Catalog item into New Request (Flow C) */
export function buildServiceRequestDraftFromCatalog(item = {}) {
    const cycle = String(item?.billingCycle || 'One-Time').trim();
    const defaultUnit = cycle === 'Monthly' ? 'Month' : (cycle === 'Annual' ? 'Year' : 'Service');
    const fee = Math.max(0, Number(item?.defaultCost || 0) || 0);
    return {
        requestType: 'Service Order',
        serviceCategory: String(item?.category || SERVICE_CATEGORIES[0]).trim(),
        serviceType: String(item?.serviceType || SERVICE_TYPES[0]).trim(),
        assetReference: String(item?.assetReference || item?.name || '').trim(),
        currentMileage: String(item?.currentMileage || '').trim(),
        nextServiceDue: String(item?.nextServiceDue || '').trim(),
        vendorId: String(item?.vendorId || '').trim(),
        supplier: String(item?.vendorName || '').trim(),
        paymentTerms: String(item?.paymentTerms || '').trim(),
        purpose: String(item?.inclusions || '').trim().slice(0, 200),
        itemName: String(item?.name || '').trim(),
        specification: String(item?.inclusions || '').trim().slice(0, 180),
        unit: defaultUnit,
        price: fee,
        priceUnknown: fee <= 0
    };
}

/** Service order engagement types */
export const SERVICE_TYPES = [
    'Repair / Breakdown',
    'Preventive Maintenance',
    'Recurring Subscription',
    'Annual / Quarterly Contract',
    'Outsourced Inspection'
];

/** Flow C: Service & Maintenance Work Order statuses */
export const SERVICE_STATUSES = ['Pending', 'MD Approval Pending', 'Approved', 'Qty Consent Pending', 'Amendment Pending', 'Ordered', 'Completed', 'Rejected', 'Cancelled'];

/** Active (non-terminal) request statuses kept live via bounded startup listeners */
export const ACTIVE_WORKFLOW_STATUSES = [
    'Pending', 'MD Approval Pending', 'Approved', 'Qty Consent Pending', 'Amendment Pending',
    'Ordered', 'Partially Received', 'Partially Issued'
];

/** Conservative Firestore read caps to protect the Firebase Spark daily read quota (50,000/day) */
export const SPARK_QUERY_LIMITS = {
    STARTUP_ACTIVE: 150,
    STARTUP_USER_RECENT: 40,
    DASHBOARD_MONTH: 150,
    DASHBOARD_RANGE: 250,
    MY_REQUESTS_RANGE: 250,
    REPORTS_RANGE: 500,
    MOVEMENTS_RANGE: 300,
    NOTIFICATIONS: 20,
    UNPAID_CREDITS: 100
};

/** Flow A: Department Requisition lifecycle statuses */
export const REQUISITION_STATUSES = ['Pending', 'Approved', 'Partially Issued', 'Issued', 'Rejected', 'Cancelled'];

/** Flow B: Purchase Order lifecycle statuses */
export const PURCHASE_STATUSES = ['Pending', 'Approved', 'Qty Consent Pending', 'Amendment Pending', 'Ordered', 'Partially Received', 'Received', 'Partially Issued', 'Issued', 'Rejected', 'Cancelled'];

/** Measurement units for requested items and inventory */
export const UNITS = [
    'Pcs', 'Kg', 'Gram', 'Liter', 'ml', 'Each',
    'Box', 'Carton', 'Pack', 'Packet', 'Bag', 'Sack',
    'Bottle', 'Can', 'Jar', 'Tin', 'Gallon', 'Drum',
    'Roll', 'Sheet', 'Meter', 'Pair', 'Dozen', 'Tray',
    'Crate', 'Bundle', 'Set', 'Bar', 'Tube', 'Unit'
];

/** Friendly display labels for unit dropdowns (shows 'Pis' alias alongside 'Pcs') */
export const UNIT_LABELS = {
    'Pcs': 'Pcs (Pis / Pieces)',
    'Gram': 'Gram (g)',
    'ml': 'ml (Milliliter)',
    'Meter': 'Meter (m)'
};

export function formatUnitLabel(unit) {
    return UNIT_LABELS[unit] || unit || 'Each';
}

export const DEFAULT_PAYMENT_TERM = 'Cash on Delivery';

const LEGACY_PAYMENT_TERM_ALIASES = {
    'Net 7': 'Pay Within 7 Days',
    'Net 15': 'Pay Within 15 Days',
    'Net 30': 'Pay Within 30 Days',
    'Net 60': 'Monthly Credit (End of Month)'
};

/** Plain-language hotel supplier payment options */
export const PAYMENT_TERMS = [
    'Cash on Delivery',
    'Advance Payment',
    '50% Advance / 50% on Delivery',
    'Pay Within 7 Days',
    'Pay Within 15 Days',
    'Pay Within 30 Days',
    'Monthly Credit (End of Month)',
    'Bank Transfer on Invoice',
    'Petty Cash Reimbursement'
];

export const PAYMENT_STATUSES = ['Unpaid', 'Partially Paid', 'Paid'];

/** Payment terms considered deferred / credit purchases (owed after order/delivery) */
export const CREDIT_PAYMENT_TERMS = [
    'Pay Within 7 Days',
    'Pay Within 15 Days',
    'Pay Within 30 Days',
    'Monthly Credit (End of Month)',
    'Bank Transfer on Invoice'
];

/** Exact Firestore query list (<= 10 items) covering current + legacy credit terms */
export const CREDIT_PAYMENT_TERMS_QUERY = [
    ...CREDIT_PAYMENT_TERMS,
    ...Object.keys(LEGACY_PAYMENT_TERM_ALIASES)
];

export function normalizePaymentTerm(term) {
    const clean = String(term || '').trim();
    if (!clean) return DEFAULT_PAYMENT_TERM;
    return LEGACY_PAYMENT_TERM_ALIASES[clean] || clean;
}

/**
 * Returns true when a payment term represents a credit / deferred supplier payment.
 */
export function isCreditPaymentTerm(term) {
    const norm = normalizePaymentTerm(term);
    if (!norm) return false;
    if (CREDIT_PAYMENT_TERMS.includes(norm)) return true;
    return /\b(credit|pay within|on invoice|net\s*\d+)\b/i.test(norm);
}

/**
 * Computes supplier payment due date (YYYY-MM-DD) from base order/delivery date and payment terms.
 */
export function computePaymentDueDateIso(baseDateInput = new Date(), paymentTerms = DEFAULT_PAYMENT_TERM) {
    let base;
    if (baseDateInput instanceof Date) base = new Date(baseDateInput.getTime());
    else if (typeof baseDateInput?.toDate === 'function') base = baseDateInput.toDate();
    else if (typeof baseDateInput?.seconds === 'number') base = new Date(baseDateInput.seconds * 1000);
    else if (typeof baseDateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(baseDateInput.trim())) {
        const [y, m, d] = baseDateInput.trim().split('-').map(Number);
        base = new Date(y, m - 1, d);
    } else {
        base = new Date(baseDateInput || Date.now());
    }
    if (Number.isNaN(base.getTime())) base = new Date();
    const norm = normalizePaymentTerm(paymentTerms);
    if (norm === 'Pay Within 7 Days') base.setDate(base.getDate() + 7);
    else if (norm === 'Pay Within 15 Days') base.setDate(base.getDate() + 15);
    else if (norm === 'Pay Within 30 Days') base.setDate(base.getDate() + 30);
    else if (norm === 'Monthly Credit (End of Month)') base = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    return getLocalDateIsoString(base);
}

/**
 * Computes net payable balance, AP status, and overdue flag after deducting RTV credit notes and recorded payments.
 */
/**
 * Computes Ethiopian-style Withholding Tax (WHT) on pre-VAT base value.
 * If prices already include VAT or VAT is added on top, WHT applies on the pre-VAT base amount.
 */
export function computeWhtAmount(grossTotal, whtRatePct = 0, { taxRate = 0 } = {}) {
    const gross = Math.max(0, Number(grossTotal) || 0);
    const rate = Math.max(0, Math.min(100, Number(whtRatePct) || 0));
    const vat = Math.max(0, Number(taxRate) || 0);
    if (gross <= 0 || rate <= 0) return 0;
    const preVatBase = vat > 0 ? (gross / (1 + vat / 100)) : gross;
    return roundQty(preVatBase * (rate / 100), 2);
}

/**
 * Evaluates whether a PO or Service Order requires a 3-quote RFQ comparison sheet.
 */
export function evaluateRfqCompliance(req = {}, thresholdAmount = 0) {
    const threshold = Math.max(0, Number(thresholdAmount) || 0);
    const total = getEffectiveRequestCost(req);
    const quotes = (Array.isArray(req?.rfqQuotes) ? req.rfqQuotes : []).filter(q => q && String(q.vendorName || '').trim() && Number(q.totalPrice || 0) >= 0);
    const required = Boolean(isExternalOrder(req) && threshold > 0 && total >= threshold);
    const sorted = [...quotes].sort((a, b) => Number(a.totalPrice || 0) - Number(b.totalPrice || 0));
    const winnerQuote = quotes.find(q => q.selected === true) || null;
    return {
        required,
        threshold,
        quoteCount: quotes.length,
        isCompliant: !required || quotes.length >= 2,
        lowestQuote: sorted[0] || null,
        winnerQuote
    };
}

/**
 * Computes lifetime maintenance stats for an asset from its historical Service Orders.
 */
export function computeAssetLifetimeStats(orders = []) {
    const list = (Array.isArray(orders) ? orders : []).filter(o => o && isServiceRequest(o) && !['Rejected', 'Cancelled'].includes(o.status));
    let totalSpend = 0;
    let completedCount = 0;
    let lastServiceDate = '';
    let latestMileage = '';
    let nextServiceDue = '';
    for (const o of list) {
        totalSpend += getEffectiveRequestCost(o);
        if (o.status === 'Completed') completedCount += 1;
        const dStr = o.completionDate || (o.createdAt?.toDate ? getLocalDateIsoString(o.createdAt.toDate()) : '');
        if (dStr && dStr > lastServiceDate) {
            lastServiceDate = dStr;
            if (o.nextMileage || o.currentMileage) latestMileage = o.nextMileage || o.currentMileage;
        }
        if (o.nextServiceDue && (!nextServiceDue || o.nextServiceDue > nextServiceDue)) {
            nextServiceDue = o.nextServiceDue;
        }
    }
    return {
        totalOrders: list.length,
        completedCount,
        totalSpend: roundQty(totalSpend, 2),
        avgCost: list.length > 0 ? roundQty(totalSpend / list.length, 2) : 0,
        lastServiceDate,
        latestMileage,
        nextServiceDue
    };
}

export function computePaymentSummary(req = {}, refDate = new Date()) {
    const grossTotal = roundQty(getEffectiveRequestCost(req), 2);
    const creditNoteTotal = roundQty(Math.max(0, Number(req?.creditNoteTotal || 0)), 2);
    const whtRate = Math.max(0, Math.min(100, Number(req?.whtRate || 0)));
    const rawWht = req?.whtAmount !== undefined && req?.whtAmount !== null && Number(req.whtAmount) > 0
        ? roundQty(Number(req.whtAmount), 2)
        : computeWhtAmount(grossTotal, whtRate, { taxRate: Number(req?.taxRate || 0) });
    const whtAmount = roundQty(Math.min(Math.max(0, grossTotal - creditNoteTotal), rawWht), 2);
    const netPayable = roundQty(Math.max(0, grossTotal - creditNoteTotal - whtAmount), 2);
    const paidAmount = roundQty(Math.max(0, Number(req?.paidAmount || 0)), 2);
    const balanceDue = roundQty(Math.max(0, netPayable - paidAmount), 2);
    let paymentStatus = 'Unpaid';
    if (netPayable <= 0.009 || paidAmount >= netPayable - 0.009) paymentStatus = 'Paid';
    else if (paidAmount > 0.009) paymentStatus = 'Partially Paid';
    const baseDate = req?.lastReceivedAt || req?.completedAt || req?.orderedAt || req?.createdAt || refDate;
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(req?.paymentDueDate || '').trim())
        ? String(req.paymentDueDate).trim()
        : computePaymentDueDateIso(baseDate, req?.paymentTerms || DEFAULT_PAYMENT_TERM);
    const todayIso = getLocalDateIsoString(refDate);
    const isOverdue = Boolean(paymentStatus !== 'Paid' && dueDate && todayIso && dueDate < todayIso);
    return { grossTotal, creditNoteTotal, whtRate, whtAmount, netPayable, paidAmount, balanceDue, paymentStatus, dueDate, isOverdue };
}

/** Purchase & Service Order statuses eligible for Accounts Payable tracking. */
export const AP_TRACKABLE_STATUSES = ['Ordered', 'Partially Received', 'Received', 'Partially Issued', 'Issued', 'Completed'];

/**
 * Returns true when a request is an external order (Purchase Order or Service Order) eligible for AP payment tracking.
 */
export function isApTrackablePO(req) {
    return Boolean(req && isExternalOrder(req) && AP_TRACKABLE_STATUSES.includes(req.status));
}

/**
 * Returns true when a request is an AP-trackable Credit Purchase Order with an unpaid balance.
 */
export function isUnpaidCreditPO(req, refDate = new Date()) {
    if (!isApTrackablePO(req)) return false;
    const isCredit = Boolean(req?.isCreditPurchase) || isCreditPaymentTerm(req?.paymentTerms);
    if (!isCredit) return false;
    const summary = computePaymentSummary(req, refDate);
    return summary.paymentStatus !== 'Paid' && summary.balanceDue > 0.009;
}

/**
 * Finds all unpaid credit POs across a request list, flagging matches for the selected vendor(s)
 * and sorting overdue items first, then earliest due date.
 */
export function findUnpaidCreditPOs(requests = [], {
    excludeRequestId = '',
    vendorIds = [],
    vendorNames = [],
    refDate = new Date()
} = {}) {
    const targetIds = new Set((Array.isArray(vendorIds) ? vendorIds : [vendorIds]).map(v => String(v || '').trim()).filter(Boolean));
    const targetNames = new Set((Array.isArray(vendorNames) ? vendorNames : [vendorNames]).map(v => String(v || '').trim().toLowerCase()).filter(Boolean));
    const seen = new Set();
    const allUnpaid = [];
    const sameVendorUnpaid = [];
    const otherVendorUnpaid = [];

    for (const req of (Array.isArray(requests) ? requests : [])) {
        if (!req || !req.id || req.id === excludeRequestId || seen.has(req.id)) continue;
        if (!isUnpaidCreditPO(req, refDate)) continue;
        seen.add(req.id);
        const summary = computePaymentSummary(req, refDate);
        const reqVendors = extractRequestVendors(req);
        const entryIds = [req.vendorId, ...reqVendors.map(v => v.vendorId)].map(v => String(v || '').trim()).filter(Boolean);
        const entryNames = [req.supplier, ...reqVendors.map(v => v.name)].map(v => String(v || '').trim().toLowerCase()).filter(Boolean);
        const matchesVendor = (targetIds.size > 0 && entryIds.some(id => targetIds.has(id))) ||
            (targetNames.size > 0 && entryNames.some(nm => targetNames.has(nm)));

        const row = {
            id: req.id,
            ref: getDisplayRequestRef(req),
            supplier: req.supplier || reqVendors.map(v => v.name).join(', ') || 'Vendor',
            paymentTerms: normalizePaymentTerm(req.paymentTerms),
            department: req.department || 'Hotel',
            dueDate: summary.dueDate || '',
            balanceDue: summary.balanceDue,
            netPayable: summary.netPayable,
            paidAmount: summary.paidAmount,
            paymentStatus: summary.paymentStatus,
            isOverdue: summary.isOverdue,
            matchesVendor
        };
        allUnpaid.push(row);
        if (matchesVendor) sameVendorUnpaid.push(row);
        else otherVendorUnpaid.push(row);
    }

    const byUrgency = (a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        return b.balanceDue - a.balanceDue;
    };
    allUnpaid.sort(byUrgency);
    sameVendorUnpaid.sort(byUrgency);
    otherVendorUnpaid.sort(byUrgency);

    const totalUnpaidBalance = roundQty(allUnpaid.reduce((s, r) => s + r.balanceDue, 0), 2);
    const sameVendorBalance = roundQty(sameVendorUnpaid.reduce((s, r) => s + r.balanceDue, 0), 2);
    const overdueRows = allUnpaid.filter(r => r.isOverdue);
    const overdueBalance = roundQty(overdueRows.reduce((s, r) => s + r.balanceDue, 0), 2);

    return {
        allUnpaid,
        sameVendorUnpaid,
        otherVendorUnpaid,
        totalUnpaidBalance,
        sameVendorBalance,
        overdueCount: overdueRows.length,
        overdueBalance
    };
}

/**
 * Finds ALL AP-trackable POs and Service Orders with an unpaid balance (matching Reports AP totals),
 * separated into deferred Credit purchases vs Non-Credit orders (Cash on Delivery, Advance, Petty Cash).
 */
export function findUnpaidPayablePOs(requests = [], {
    excludeRequestId = '',
    refDate = new Date()
} = {}) {
    const seen = new Set();
    const allUnpaid = [];
    const creditUnpaid = [];
    const nonCreditUnpaid = [];

    for (const req of (Array.isArray(requests) ? requests : [])) {
        if (!req || !req.id || req.id === excludeRequestId || seen.has(req.id)) continue;
        if (!isApTrackablePO(req)) continue;
        const summary = computePaymentSummary(req, refDate);
        if (summary.paymentStatus === 'Paid' || summary.balanceDue <= 0.009) continue;
        seen.add(req.id);
        const isCredit = Boolean(req?.isCreditPurchase) || isCreditPaymentTerm(req?.paymentTerms);
        const reqVendors = extractRequestVendors(req);
        const row = {
            id: req.id,
            ref: getDisplayRequestRef(req),
            supplier: req.supplier || reqVendors.map(v => v.name).join(', ') || 'Vendor',
            paymentTerms: normalizePaymentTerm(req.paymentTerms),
            department: req.department || 'Hotel',
            dueDate: summary.dueDate || '',
            balanceDue: summary.balanceDue,
            netPayable: summary.netPayable,
            paidAmount: summary.paidAmount,
            paymentStatus: summary.paymentStatus,
            isOverdue: summary.isOverdue,
            isCredit
        };
        allUnpaid.push(row);
        if (isCredit) creditUnpaid.push(row);
        else nonCreditUnpaid.push(row);
    }

    const byUrgency = (a, b) => {
        if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
        if (a.isCredit !== b.isCredit) return a.isCredit ? -1 : 1;
        if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        return b.balanceDue - a.balanceDue;
    };
    allUnpaid.sort(byUrgency);
    creditUnpaid.sort(byUrgency);
    nonCreditUnpaid.sort(byUrgency);

    const creditOverdue = creditUnpaid.filter(r => r.isOverdue);
    const nonCreditOverdue = nonCreditUnpaid.filter(r => r.isOverdue);
    const allOverdue = allUnpaid.filter(r => r.isOverdue);

    return {
        allUnpaid,
        creditUnpaid,
        nonCreditUnpaid,
        totalUnpaidBalance: roundQty(allUnpaid.reduce((s, r) => s + r.balanceDue, 0), 2),
        creditUnpaidBalance: roundQty(creditUnpaid.reduce((s, r) => s + r.balanceDue, 0), 2),
        nonCreditUnpaidBalance: roundQty(nonCreditUnpaid.reduce((s, r) => s + r.balanceDue, 0), 2),
        overdueCount: allOverdue.length,
        overdueBalance: roundQty(allOverdue.reduce((s, r) => s + r.balanceDue, 0), 2),
        creditOverdueCount: creditOverdue.length,
        creditOverdueBalance: roundQty(creditOverdue.reduce((s, r) => s + r.balanceDue, 0), 2),
        nonCreditOverdueCount: nonCreditOverdue.length,
        nonCreditOverdueBalance: roundQty(nonCreditOverdue.reduce((s, r) => s + r.balanceDue, 0), 2)
    };
}

/**
 * Evaluates a request against an AP payment status filter ('', 'Unpaid', 'Partially Paid', 'Paid', 'Overdue', 'Credit', 'CreditUnpaid').
 */
export function matchesPaymentStatusFilter(req, paymentFilter = '', refDate = new Date()) {
    const clean = String(paymentFilter || '').trim();
    if (!clean) return true;
    if (!isApTrackablePO(req)) return false;
    if (clean === 'Credit') return Boolean(req?.isCreditPurchase) || isCreditPaymentTerm(req?.paymentTerms);
    if (clean === 'CreditUnpaid') return isUnpaidCreditPO(req, refDate);
    const summary = computePaymentSummary(req, refDate);
    if (clean === 'Overdue') return summary.isOverdue;
    return summary.paymentStatus === clean;
}

/**
 * Computes Accounts Payable totals and status counts purely in memory from already-loaded requests.
 * Zero extra Firestore reads required.
 */
export function computeApPaymentAnalytics(requests = [], refDate = new Date()) {
    let trackedCount = 0;
    let unpaidCount = 0;
    let partialCount = 0;
    let paidCount = 0;
    let overdueCount = 0;
    let creditCount = 0;
    let unpaidCreditCount = 0;
    let unpaidCreditBalance = 0;
    let totalNetPayable = 0;
    let totalPaid = 0;
    let totalBalanceDue = 0;
    let overdueAmount = 0;

    for (const req of (Array.isArray(requests) ? requests : [])) {
        if (!isApTrackablePO(req)) continue;
        const s = computePaymentSummary(req, refDate);
        const isCredit = Boolean(req?.isCreditPurchase) || isCreditPaymentTerm(req?.paymentTerms);
        trackedCount += 1;
        totalNetPayable += s.netPayable;
        totalPaid += s.paidAmount;
        totalBalanceDue += s.balanceDue;
        if (isCredit) {
            creditCount += 1;
            if (s.paymentStatus !== 'Paid' && s.balanceDue > 0.009) {
                unpaidCreditCount += 1;
                unpaidCreditBalance += s.balanceDue;
            }
        }
        if (s.paymentStatus === 'Paid') paidCount += 1;
        else if (s.paymentStatus === 'Partially Paid') partialCount += 1;
        else unpaidCount += 1;
        if (s.isOverdue) {
            overdueCount += 1;
            overdueAmount += s.balanceDue;
        }
    }

    return {
        trackedCount,
        unpaidCount,
        partialCount,
        paidCount,
        overdueCount,
        creditCount,
        unpaidCreditCount,
        unpaidCreditBalance: roundQty(unpaidCreditBalance, 2),
        totalNetPayable: roundQty(totalNetPayable, 2),
        totalPaid: roundQty(totalPaid, 2),
        totalBalanceDue: roundQty(totalBalanceDue, 2),
        overdueAmount: roundQty(overdueAmount, 2)
    };
}

/**
 * Strictly validates an external attachment URL (HTTPS only; rejects javascript:, data:, http:).
 */
export function validateSafeAttachmentUrl(rawUrl) {
    const clean = String(rawUrl || '').trim();
    if (!clean) return { valid: false, error: 'Attachment URL is required.' };
    if (/[\s<>'"]/.test(clean)) return { valid: false, error: 'URL contains invalid characters.' };
    let parsed;
    try {
        parsed = new URL(clean);
    } catch (_) {
        return { valid: false, error: 'Please enter a valid https:// URL.' };
    }
    if (parsed.protocol !== 'https:') {
        return { valid: false, error: 'Only secure https:// attachment links are permitted.' };
    }
    return { valid: true, url: parsed.toString() };
}

/** Allowed file types and size limit for direct Cloudinary PO/Requisition attachments. */
export const ATTACHMENT_ALLOWED_MIME_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
export const ATTACHMENT_ALLOWED_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'];
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Validates a browser File object before uploading to Cloudinary (rejects scripts, HTML, SVG, oversized files).
 */
export function validateAttachmentFile(file, maxBytes = ATTACHMENT_MAX_BYTES) {
    if (!file) return { valid: false, error: 'Please select a PDF or image file to upload.' };
    const name = String(file.name || '').trim();
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    const mime = String(file.type || '').toLowerCase();
    const size = Number(file.size || 0);
    if (size <= 0) return { valid: false, error: 'Selected file is empty.' };
    if (size > maxBytes) {
        return { valid: false, error: `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB upload limit.` };
    }
    const mimeOk = mime && ATTACHMENT_ALLOWED_MIME_TYPES.includes(mime);
    const extOk = ext && ATTACHMENT_ALLOWED_EXTENSIONS.includes(ext);
    if (!mimeOk && !extOk) {
        return { valid: false, error: 'Only PDF, JPG, PNG, and WebP files are allowed.' };
    }
    if (mime && !mimeOk) {
        return { valid: false, error: `Unsupported file type (${mime}). Allowed: PDF, JPG, PNG, WebP.` };
    }
    return { valid: true, ext: ext || (mime === 'application/pdf' ? 'pdf' : mime.split('/')[1]) };
}

/** Default store / sub-store locations for multi-store transfers (editable in Settings). */
export const DEFAULT_STORE_LOCATIONS = ['Central Store', 'Kitchen Store', 'Bar Store', 'Housekeeping Store'];

/** Standardized waste / spoilage / staff-meal write-off reasons. */
export const WASTE_REASONS = ['Expired', 'Broken', 'Spillage', 'Pest', 'Staff Meal', 'Damage', 'Spoilage / Kitchen Prep'];

/** Merges an incoming batch/expiry entry into an inventory item's batches array (FEFO-sorted). */
export function mergeInventoryBatches(existingBatches = [], incoming = null) {
    const list = (Array.isArray(existingBatches) ? existingBatches : [])
        .filter(b => b && Number(b.qty || 0) > 0.0001)
        .map(b => ({
            batchNo: String(b.batchNo || '').trim(),
            expiryDate: String(b.expiryDate || '').trim(),
            qty: roundQty(Number(b.qty || 0), 3),
            receivedAt: String(b.receivedAt || '').trim()
        }));
    if (incoming && Number(incoming.qty || 0) > 0 && (incoming.batchNo || incoming.expiryDate)) {
        const bNo = String(incoming.batchNo || '').trim();
        const exp = String(incoming.expiryDate || '').trim();
        const hit = list.find(b => b.batchNo.toLowerCase() === bNo.toLowerCase() && b.expiryDate === exp);
        if (hit) {
            hit.qty = roundQty(hit.qty + Number(incoming.qty || 0), 3);
        } else {
            list.push({
                batchNo: bNo || `B-${exp || getLocalDateIsoString()}`,
                expiryDate: exp,
                qty: roundQty(Number(incoming.qty || 0), 3),
                receivedAt: getLocalDateIsoString()
            });
        }
    }
    list.sort((a, b) => {
        if (!a.expiryDate && !b.expiryDate) return 0;
        if (!a.expiryDate) return 1;
        if (!b.expiryDate) return -1;
        return a.expiryDate.localeCompare(b.expiryDate);
    });
    return list;
}

/** Finds expired or soon-to-expire inventory batches sorted FEFO (zero extra Firestore reads). */
export function computeExpiringBatches(inventoryItems = [], { withinDays = 30, refDate = new Date() } = {}) {
    const todayIso = getLocalDateIsoString(refDate);
    const todayMs = new Date(`${todayIso}T00:00:00`).getTime();
    const out = [];
    for (const item of (Array.isArray(inventoryItems) ? inventoryItems : [])) {
        if (!item || !Array.isArray(item.batches) || item.batches.length === 0) continue;
        for (const b of item.batches) {
            if (!b || !b.expiryDate || Number(b.qty || 0) <= 0.0001) continue;
            const expMs = new Date(`${b.expiryDate}T00:00:00`).getTime();
            if (Number.isNaN(expMs)) continue;
            const daysUntilExpiry = Math.round((expMs - todayMs) / 86400000);
            if (daysUntilExpiry <= withinDays) {
                out.push({
                    itemId: item.id,
                    itemName: item.name || 'Item',
                    category: item.category || 'General',
                    unit: item.unit || 'Each',
                    batchNo: b.batchNo || 'Batch',
                    expiryDate: b.expiryDate,
                    qty: roundQty(Number(b.qty || 0), 3),
                    daysUntilExpiry,
                    isExpired: daysUntilExpiry < 0
                });
            }
        }
    }
    out.sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry);
    return out;
}

/** Computes Spoilage / Waste / Staff-Meal totals grouped by reason from stock movements. */
export function computeWasteSummary(movements = []) {
    const byReason = {};
    let totalCount = 0;
    let totalValue = 0;
    let totalQty = 0;
    for (const m of (Array.isArray(movements) ? movements : [])) {
        if (!m || m.type !== 'OUT') continue;
        if (m.entryKind !== 'WASTE' && !m.wasteReason) continue;
        const reason = String(m.wasteReason || 'Expired').trim() || 'Expired';
        const qty = Math.max(0, Number(m.quantity || 0));
        const val = m.wasteValue !== undefined && m.wasteValue !== null
            ? Math.max(0, Number(m.wasteValue || 0))
            : roundQty(qty * Math.max(0, Number(m.unitPrice || 0)), 2);
        if (!byReason[reason]) byReason[reason] = { count: 0, qty: 0, value: 0 };
        byReason[reason].count += 1;
        byReason[reason].qty = roundQty(byReason[reason].qty + qty, 3);
        byReason[reason].value = roundQty(byReason[reason].value + val, 2);
        totalCount += 1;
        totalQty = roundQty(totalQty + qty, 3);
        totalValue = roundQty(totalValue + val, 2);
    }
    return { totalCount, totalQty, totalValue, byReason };
}

/** Updates a per-location stock map atomically during a sub-store transfer without altering total stock. */
export function computeLocationStockAfterTransfer(stockByLocation = {}, totalStock = 0, fromStore = 'Central Store', toStore = 'Kitchen Store', qty = 0, defaultStore = 'Central Store') {
    const cleanFrom = String(fromStore || '').trim();
    const cleanTo = String(toStore || '').trim();
    const moveQty = roundQty(Math.max(0, Number(qty) || 0), 3);
    if (!cleanFrom || !cleanTo || cleanFrom.toLowerCase() === cleanTo.toLowerCase()) {
        return { valid: false, error: 'Source and destination stores must be different.' };
    }
    if (moveQty <= 0) {
        return { valid: false, error: 'Transfer quantity must be greater than 0.' };
    }
    const map = {};
    let hasEntries = false;
    if (stockByLocation && typeof stockByLocation === 'object') {
        for (const [k, v] of Object.entries(stockByLocation)) {
            const num = roundQty(Math.max(0, Number(v) || 0), 3);
            if (k && num >= 0) {
                map[k] = num;
                hasEntries = true;
            }
        }
    }
    if (!hasEntries && Number(totalStock || 0) > 0) {
        map[defaultStore] = roundQty(Number(totalStock || 0), 3);
    }
    const availableFrom = roundQty(Number(map[cleanFrom] || 0), 3);
    if (moveQty > availableFrom + 0.0001) {
        return { valid: false, error: `Insufficient stock in ${cleanFrom} (available: ${availableFrom}).` };
    }
    map[cleanFrom] = roundQty(Math.max(0, availableFrom - moveQty), 3);
    map[cleanTo] = roundQty(Number(map[cleanTo] || 0) + moveQty, 3);
    return { valid: true, stockByLocation: map, fromRemaining: map[cleanFrom], toNewStock: map[cleanTo] };
}

/**
 * Formats a sequential human-readable number (PO-YYYY-NNNN, REQ-YYYY-NNNN, WO-YYYY-NNNN, or STV-YYYY-NNNN).
 */
export function formatRequestNumber(typeOrIsPO, year, seq) {
    const prefix = (typeOrIsPO === 'STV' || typeOrIsPO === 'transfer')
        ? 'STV'
        : ((typeOrIsPO === 'service' || typeOrIsPO === 'WO' || typeOrIsPO === 'Service Order')
            ? 'WO'
            : (typeOrIsPO ? 'PO' : 'REQ'));
    const y = String(year || new Date().getFullYear());
    const n = Math.max(1, Math.floor(Number(seq) || 1));
    return `${prefix}-${y}-${String(n).padStart(4, '0')}`;
}

/**
 * Returns the display reference for a request (human-friendly requestNumber if present, else #docId prefix).
 */
export function getDisplayRequestRef(req) {
    if (req?.requestNumber && String(req.requestNumber).trim()) {
        return String(req.requestNumber).trim();
    }
    const id = String(req?.id || '').trim();
    return id ? `#${id.slice(0, 8)}` : '#N/A';
}

/** Terminal statuses eligible for archival. */
export const ARCHIVABLE_STATUSES = ['Issued', 'Received', 'Completed', 'Rejected', 'Cancelled'];

/**
 * Returns true if a request is in a terminal state and not yet archived.
 */
export function isRequestArchivable(req) {
    return Boolean(req && ARCHIVABLE_STATUSES.includes(req.status) && req.archived !== true);
}

/** Open PO statuses considered already covering a low-stock item to avoid duplicate restock drafts. */
export const OPEN_RESTOCK_STATUSES = ['Pending', 'Approved', 'Qty Consent Pending', 'Amendment Pending', 'Ordered', 'Partially Received'];

/**
 * Returns the YYYY-MM string immediately before the supplied period.
 */
export function getPreviousMonthPeriod(period) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(period || '').trim());
    if (!m) return '';
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (mo < 1 || mo > 12) return '';
    const prev = new Date(y, mo - 2, 1);
    return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Computes positive unused budget balance from the immediately preceding month for optional carryover.
 */
export function computeBudgetCarryoverAmount({ department, period, budgets = [], liveSpendMap = new Map() } = {}) {
    const prevPeriod = getPreviousMonthPeriod(period);
    if (!department || !prevPeriod || !Array.isArray(budgets)) return { amount: 0, fromPeriod: prevPeriod };
    const prevDoc = budgets.find(b => b && b.department === department && b.month === prevPeriod);
    if (!prevDoc) return { amount: 0, fromPeriod: prevPeriod };
    const prevAllocated = Number(prevDoc.amount || 0) + Number(prevDoc.carryoverAmount || 0);
    const key = `${prevPeriod}::${department}`;
    const liveSpent = Number(liveSpendMap?.get?.(key) || 0);
    const persistedSpent = Number(prevDoc.spentAmount || 0);
    const prevSpent = Math.max(liveSpent, persistedSpent);
    const leftover = roundQty(Math.max(0, prevAllocated - prevSpent), 2);
    return { amount: leftover, fromPeriod: prevPeriod };
}

/**
 * Scans inventory items at/below minimum stock, skips items already covered by an open PO,
 * and computes suggested replenishment quantities using per-item reorderQty (or 2x min - stock).
 */
export function computeReplenishmentSuggestions({ inventoryItems = [], requests = [] } = {}) {
    const openItemIds = new Set();
    const openItemNames = new Set();
    for (const req of (Array.isArray(requests) ? requests : [])) {
        if (!req || req.archived === true || !isPurchaseRequest(req)) continue;
        if (!OPEN_RESTOCK_STATUSES.includes(req.status)) continue;
        for (const it of (Array.isArray(req.items) ? req.items : [])) {
            if (it?.rejectedByApprover) continue;
            if (it?.itemId) openItemIds.add(String(it.itemId));
            const cleanName = String(it?.name || '').trim().toLowerCase();
            if (cleanName) openItemNames.add(cleanName);
        }
    }

    const suggestions = [];
    let skippedOpenCount = 0;
    for (const item of (Array.isArray(inventoryItems) ? inventoryItems : [])) {
        if (!item) continue;
        const stock = Number(item.stock ?? 0);
        const min = Number(item.min ?? 0);
        if (stock > min) continue;
        const cleanName = String(item.name || '').trim().toLowerCase();
        const covered = (item.id && openItemIds.has(String(item.id))) || (cleanName && openItemNames.has(cleanName));
        if (covered) {
            skippedOpenCount += 1;
            continue;
        }
        const configuredReorder = Number(item.reorderQty || 0);
        const targetStock = min > 0 ? (min * 2) : Math.max(stock + 1, 1);
        const suggestedQty = configuredReorder > 0
            ? roundQty(configuredReorder, 2)
            : Math.max(1, Math.ceil(targetStock - stock));
        suggestions.push({
            item,
            stock,
            min,
            reorderQty: configuredReorder,
            suggestedQty
        });
    }
    return { suggestions, skippedOpenCount };
}

/**
 * Builds a safe mailto: link for manual email fallback without exposing unescaped markup.
 */
export function buildMailtoHref({ to = '', subject = '', body = '' } = {}) {
    const cleanTo = String(to || '').trim();
    const params = [];
    if (subject) params.push(`subject=${encodeURIComponent(String(subject))}`);
    if (body) params.push(`body=${encodeURIComponent(String(body))}`);
    return `mailto:${encodeURIComponent(cleanTo)}${params.length ? `?${params.join('&')}` : ''}`;
}

/**
 * Builds an EmailJS REST API payload (non-secret public key, Spark-compatible free tier).
 */
export function buildEmailNotificationPayload({ config = {}, toEmail = '', subject = '', message = '', requestRef = '' } = {}) {
    const serviceId = String(config?.serviceId || '').trim();
    const templateId = String(config?.templateId || '').trim();
    const publicKey = String(config?.publicKey || '').trim();
    const recipient = String(toEmail || '').trim();
    if (config?.enabled !== true || !serviceId || !templateId || !publicKey || !recipient) {
        return null;
    }
    return {
        service_id: serviceId,
        template_id: templateId,
        user_id: publicKey,
        template_params: {
            to_email: recipient,
            subject: String(subject || 'Hotel PO Notification'),
            message: String(message || ''),
            request_ref: String(requestRef || '')
        }
    };
}

/**
 * Default package conversion factors if not explicitly specified on the item.
 * E.g., when ordering 1 Box or Bag of an item whose base unit is Kg, Each, or Liter.
 */
export const DEFAULT_UNIT_MULTIPLIERS = {
    'Box': 10,
    'Bag': 25,
    'Sack': 50,
    'Pack': 12,
    'Carton': 24,
    'Crate': 24,
    'Dozen': 12,
    'Set': 1,
    'Each': 1,
    'Pcs': 1,
    'Pair': 1,
    'Unit': 1,
    'Kg': 1,
    'Gram': 1,
    'Liter': 1,
    'ml': 1,
    'Meter': 1,
    'Bottle': 1,
    'Roll': 1,
    'Can': 1,
    'Jar': 1,
    'Tin': 1,
    'Gallon': 1,
    'Drum': 1,
    'Packet': 1,
    'Tray': 1,
    'Bundle': 1,
    'Sheet': 1,
    'Bar': 1,
    'Tube': 1
};

/**
 * Computes package-to-base conversion factor.
 * E.g., if base unit is Kg and user selects Box (packageSize 25), returns 25.
 * Handles metric conversions (Kg <-> Gram, Liter <-> ml) automatically.
 */
export function getUnitConversionFactor(selectedUnit, baseUnit = 'Each', packageSize = 1) {
    if (!selectedUnit || !baseUnit || selectedUnit === baseUnit) {
        return 1;
    }
    const metricPairs = {
        'Gram->Kg': 0.001,
        'Kg->Gram': 1000,
        'ml->Liter': 0.001,
        'Liter->ml': 1000
    };
    const pairKey = `${selectedUnit}->${baseUnit}`;
    if (metricPairs[pairKey] !== undefined) {
        return metricPairs[pairKey];
    }
    const pkgUnits = ['Box', 'Bag', 'Sack', 'Pack', 'Carton', 'Crate', 'Dozen'];
    const isSelectedPkg = pkgUnits.includes(selectedUnit);
    const isBasePkg = pkgUnits.includes(baseUnit);
    const parsedPkg = Number(packageSize) > 1 ? Number(packageSize) : 0;

    if (isSelectedPkg && !isBasePkg) {
        return parsedPkg > 1 ? parsedPkg : (DEFAULT_UNIT_MULTIPLIERS[selectedUnit] || 1);
    }
    if (!isSelectedPkg && isBasePkg) {
        const factor = parsedPkg > 1 ? parsedPkg : (DEFAULT_UNIT_MULTIPLIERS[baseUnit] || 1);
        return factor > 0 ? (1 / factor) : 1;
    }
    const mSelected = DEFAULT_UNIT_MULTIPLIERS[selectedUnit] || 1;
    const mBase = DEFAULT_UNIT_MULTIPLIERS[baseUnit] || 1;
    return mBase > 0 ? (mSelected / mBase) : 1;
}

/** Request priority levels */
export const PRIORITIES = ['Normal', 'High', 'Urgent'];

/** Classified permission categories displayed in Settings -> Role & Permissions Control */
export const PERMISSION_CATEGORIES = [
    { id: 'requests', label: 'Requests & Visibility', desc: 'Submitting Store Requisitions, Purchase Orders, cross-department requests & queue visibility.', icon: 'fa-file-alt', color: 'blue' },
    { id: 'approvals', label: 'Approvals & Escalations', desc: 'Multi-level sign-off for Store Requisitions, external POs, over-purchases & cash-shortage consents.', icon: 'fa-check-double', color: 'amber' },
    { id: 'purchasing', label: 'Purchasing & Suppliers', desc: 'Vendor directory management, placing POs, multi-vendor quoting & document attachments.', icon: 'fa-shopping-cart', color: 'purple' },
    { id: 'inventory', label: 'Store & Warehouse Operations', desc: 'Central Store stock IN/OUT, low-stock visibility, RTV credit notes, stocktakes & SKU deletions.', icon: 'fa-boxes', color: 'emerald' },
    { id: 'finance', label: 'Budgets, Finance & Reports', desc: 'Department monthly budgets, AP supplier payments, executive reporting & exports.', icon: 'fa-chart-line', color: 'teal' },
    { id: 'admin', label: 'System & Security Controls', desc: 'Request archival, audit trails, staff provisioning, departments, RBAC matrix & AES-256 backups.', icon: 'fa-shield-alt', color: 'rose' }
];

/** Ordered privilege tiers for filtering and badge styling */
export const PERMISSION_LEVELS = ['Basic', 'Operational', 'Supervisory', 'Executive', 'Critical'];

/** Maps newly added granular permissions to legacy parent keys for backwards-compatible Firestore matrices */
export const LEGACY_PERMISSION_FALLBACK = {
    submit_on_behalf_dept: null,
    cancel_any_request: null,
    override_qty_consent: 'approve_requests',
    place_purchase_orders: null,
    view_vendors: 'manage_vendors',
    upload_attachments: null,
    complete_service_orders: null,
    manage_services: null,
    view_all_low_stock: null,
    issue_store_stock: 'manage_inventory',
    receive_po_goods: 'manage_inventory',
    manage_rtv: 'receive_po_goods',
    adjust_inventory_stock: 'manage_inventory',
    delete_inventory_items: 'manage_inventory',
    view_budgets: 'manage_budgets',
    manage_payments: 'manage_budgets',
    export_reports: 'view_reports',
    view_audit_logs: 'manage_inventory',
    archive_requests: null,
    manage_departments: 'manage_settings',
    manage_roles_permissions: 'manage_settings',
    manage_backups: null
};

/** Configurable multi-level permissions classified by domain (every key enforced in UI & rules) */
export const AVAILABLE_PERMISSIONS = [
    // Category 1: Requests & Visibility
    { id: 'create_request', category: 'requests', level: 'Basic', scope: 'UI + DB', label: 'Create Requests & Requisitions', desc: 'Submit new Store Requisitions, Purchase Orders, and Low-Stock restock orders' },
    { id: 'view_all_requests', category: 'requests', level: 'Operational', scope: 'UI + DB', label: 'View All Hotel Requests', desc: 'Read requests and PO pipelines across all hotel departments' },
    { id: 'submit_on_behalf_dept', category: 'requests', level: 'Supervisory', scope: 'UI', label: 'Order / Request on Behalf of Any Dept', desc: 'Select another target department (e.g. Storekeeper ordering directly for Kitchen so Kitchen budget is charged)' },
    { id: 'cancel_any_request', category: 'requests', level: 'Supervisory', scope: 'UI + DB', label: 'Cancel Pending / Shortage POs (Any Dept)', desc: 'Withdraw Pending requests or cancel Qty Consent Pending POs across departments' },

    // Category 2: Approvals & Escalations
    { id: 'approve_requisitions', category: 'approvals', level: 'Supervisory', scope: 'UI + DB', label: 'Approve Store Requisitions (Flow A)', desc: 'Approve, reject, or pin out individual items on internal warehouse Store Requisitions' },
    { id: 'approve_requests', category: 'approvals', level: 'Executive', scope: 'UI + DB', label: 'Approve Purchase Orders & Amendments (Flow B)', desc: 'Approve/reject external POs, pin out items, and approve/order Amendment Pending quotes' },
    { id: 'override_qty_consent', category: 'approvals', level: 'Executive', scope: 'UI + DB', label: 'Override Cash-Shortage Partial Qty Consent', desc: 'Accept, hold, or cancel Qty Consent Pending partial purchases on behalf of departments' },

    // Category 3: Purchasing & Suppliers
    { id: 'place_purchase_orders', category: 'purchasing', level: 'Operational', scope: 'UI + DB', label: 'Place POs, Quote Prices & Assign Multi-Vendors', desc: 'Place approved POs, enter prices/VAT/discounts, assign per-item vendors, and mark unbought/partial qtys' },
    { id: 'view_vendors', category: 'purchasing', level: 'Basic', scope: 'UI + DB', label: 'View Vendors & Suppliers Directory', desc: 'Read supplier profiles, TIN numbers, contact details, payment terms, and unpaid credit badges' },
    { id: 'manage_vendors', category: 'purchasing', level: 'Operational', scope: 'UI + DB', label: 'Add, Edit & Manage Vendors', desc: 'Register new suppliers and update vendor contacts, terms, or active status' },
    { id: 'upload_attachments', category: 'purchasing', level: 'Basic', scope: 'UI + DB', label: 'Upload PO Invoices, Quotes & Receipts', desc: 'Attach Cloudinary PDF/image files or verified https:// document links inside PO details' },
    { id: 'complete_service_orders', category: 'purchasing', level: 'Operational', scope: 'UI + DB', label: 'Sign Off Service & Maintenance Orders (JCC)', desc: 'Complete ordered TV/printer/DSTV/lift/car service orders and issue Job Completion Certificates without altering store stock' },
    { id: 'manage_services', category: 'purchasing', level: 'Operational', scope: 'UI + DB', label: 'Manage Service Categories & Catalog Items', desc: 'Add, rename, edit, and delete service categories, assets, default vendors, recurring cycles, fees, and inclusions' },

    // Category 4: Store & Warehouse Operations
    { id: 'view_all_low_stock', category: 'inventory', level: 'Basic', scope: 'UI', label: 'View Hotel-Wide Low Stock Alerts', desc: 'See low-stock items across the entire Central Store (otherwise restricted to own department)' },
    { id: 'manage_inventory', category: 'inventory', level: 'Operational', scope: 'UI + DB', label: 'Access Store & Edit Inventory SKUs', desc: 'Create new SKU items and edit catalog names, categories, units, prices, and minimum levels' },
    { id: 'issue_store_stock', category: 'inventory', level: 'Operational', scope: 'UI + DB', label: 'Issue Store Stock to Departments (OUT)', desc: 'Dispense approved Store Requisitions and perform direct store-to-department issuances' },
    { id: 'receive_po_goods', category: 'inventory', level: 'Operational', scope: 'UI + DB', label: 'Receive Vendor POs & Direct Dept Handover (IN)', desc: 'Receive delivered PO shipments into store, fill store stock, and direct-issue on receipt' },
    { id: 'manage_rtv', category: 'inventory', level: 'Supervisory', scope: 'UI + DB', label: 'Returns to Vendor & Credit Notes (RTV)', desc: 'Record supplier returns from Store, decrement stock, write OUT ledger entries, and generate Credit Notes' },
    { id: 'adjust_inventory_stock', category: 'inventory', level: 'Supervisory', scope: 'UI + DB', label: 'Manual Stock Adjustments, Stocktake & Baseline', desc: 'Post physical stocktake variances, edit stock balances manually, and auto-baseline opening stock' },
    { id: 'delete_inventory_items', category: 'inventory', level: 'Critical', scope: 'UI + DB', label: 'Delete & Write-Off Inventory SKUs', desc: 'Permanently remove inventory items and record store write-off ledger movements' },

    // Category 5: Budgets, Finance & Reports
    { id: 'view_budgets', category: 'finance', level: 'Operational', scope: 'UI + DB', label: 'View Department Budgets & Utilization', desc: 'Monitor monthly department spending caps, progress bars, and budget-vs-actual charts' },
    { id: 'manage_budgets', category: 'finance', level: 'Executive', scope: 'UI + DB', label: 'Set, Sync & Carryover Department Budgets', desc: 'Create/update monthly budget allocations, sync annual spend rollups, and apply budget carryover' },
    { id: 'manage_payments', category: 'finance', level: 'Executive', scope: 'UI + DB', label: 'Record Supplier Payments & Credit AP', desc: 'Log partial/full payments against PO invoices and clear unpaid/overdue credit balances' },
    { id: 'view_reports', category: 'finance', level: 'Operational', scope: 'UI', label: 'View Executive Procurement Reports', desc: 'Inspect filtered KPIs, period summaries, department spend, vendor breakdown, and detailed ledger' },
    { id: 'export_reports', category: 'finance', level: 'Operational', scope: 'UI', label: 'Export PDF Reports & Excel CSVs', desc: 'Download landscape A4 executive PDF reports and formula-safe Excel/CSV spreadsheets' },

    // Category 6: System & Security Controls
    { id: 'view_audit_logs', category: 'admin', level: 'Supervisory', scope: 'UI + DB', label: 'Inspect Stock Movement Audit & Reconciliation', desc: 'View immutable IN/OUT stock ledger history and reconcile system vs computed balances' },
    { id: 'archive_requests', category: 'admin', level: 'Supervisory', scope: 'UI + DB', label: 'Archive & Restore Closed Requests', desc: 'Archive or restore completed, rejected, or cancelled requests individually or in bulk batches' },
    { id: 'manage_departments', category: 'admin', level: 'Executive', scope: 'UI + DB', label: 'Manage Hotel Departments', desc: 'Add and delete hotel departments used across requests, users, and monthly budgets' },
    { id: 'manage_users', category: 'admin', level: 'Critical', scope: 'UI + DB', label: 'Manage Staff Accounts & Roles', desc: 'Create accounts, change user roles or departments, suspend staff, and send password resets' },
    { id: 'manage_settings', category: 'admin', level: 'Critical', scope: 'UI + DB', label: 'Manage Hotel Identity, Tax, Cloud & Email', desc: 'Configure property branding, VAT/budget rules, PO tolerance limits, Cloudinary, and EmailJS' },
    { id: 'manage_roles_permissions', category: 'admin', level: 'Critical', scope: 'UI + DB', label: 'Manage Role Permissions Matrix (RBAC)', desc: 'Modify which capabilities are granted or revoked for every hotel role' },
    { id: 'manage_backups', category: 'admin', level: 'Critical', scope: 'UI + DB', label: 'AES-256 Database Backup & Restore', desc: 'Export encrypted backups, manage backup storage settings, and execute collection restores' }
];

/** Default multi-level permissions map per role (used when not customized in Firestore) */
export const DEFAULT_ROLE_PERMISSIONS = {
    'System Administrator': AVAILABLE_PERMISSIONS.map(p => p.id),
    'General Manager': [
        'create_request', 'view_all_requests', 'submit_on_behalf_dept', 'cancel_any_request',
        'approve_requisitions', 'approve_requests', 'override_qty_consent',
        'view_vendors', 'manage_vendors', 'upload_attachments', 'complete_service_orders', 'manage_services',
        'view_all_low_stock',
        'view_budgets', 'manage_budgets', 'manage_payments', 'view_reports', 'export_reports',
        'view_audit_logs', 'archive_requests', 'manage_departments'
    ],
    'Finance Manager': [
        'create_request', 'view_all_requests', 'submit_on_behalf_dept',
        'approve_requisitions',
        'view_vendors', 'manage_vendors', 'upload_attachments', 'manage_services',
        'view_all_low_stock',
        'view_budgets', 'manage_budgets', 'manage_payments', 'view_reports', 'export_reports',
        'view_audit_logs'
    ],
    'Storekeeper': [
        'create_request', 'view_all_requests', 'submit_on_behalf_dept',
        'view_vendors', 'upload_attachments', 'complete_service_orders', 'manage_services',
        'view_all_low_stock', 'manage_inventory', 'issue_store_stock', 'receive_po_goods',
        'manage_rtv', 'adjust_inventory_stock', 'delete_inventory_items',
        'view_audit_logs'
    ],
    'Store Keeper': [
        'create_request', 'view_all_requests', 'submit_on_behalf_dept',
        'view_vendors', 'upload_attachments', 'complete_service_orders', 'manage_services',
        'view_all_low_stock', 'manage_inventory', 'issue_store_stock', 'receive_po_goods',
        'manage_rtv', 'adjust_inventory_stock', 'delete_inventory_items',
        'view_audit_logs'
    ],
    'Purchasing': [
        'create_request', 'view_all_requests', 'submit_on_behalf_dept',
        'place_purchase_orders', 'view_vendors', 'manage_vendors', 'upload_attachments', 'complete_service_orders', 'manage_services',
        'view_all_low_stock',
        'view_reports', 'export_reports'
    ],
    'User': [
        'create_request'
    ]
};

/** Inventory & Store workspace permissions (controls Store navigation, mobile dock tab, and Inventory view) */
export const INVENTORY_ACCESS_PERMISSIONS = [
    'manage_inventory',
    'issue_store_stock',
    'receive_po_goods',
    'adjust_inventory_stock',
    'delete_inventory_items',
    'view_audit_logs'
];

/**
 * Determines whether a request is a Service / Maintenance Work Order (Flow C — never modifies Store stock).
 */
export function isServiceRequest(req) {
    if (!req) return false;
    return req.requestType === REQUEST_TYPES.SERVICE ||
           req.requestType === 'service' ||
           req.requestType === 'Service Order';
}

/**
 * Determines whether a given request is an external vendor order (Flow B PO or Flow C Service Order).
 */
export function isExternalOrder(req) {
    return isPurchaseRequest(req) || isServiceRequest(req);
}

/**
 * Determines whether a given request is a Purchase Order (Flow B) or Requisition (Flow A).
 * Service Orders (Flow C) explicitly return false so they never mix with Store inventory or GRN.
 * @param {Object} req Request document data
 * @returns {boolean} True if purchase request / PO
 */
export function isPurchaseRequest(req) {
    if (!req || isServiceRequest(req)) return false;
    if (req.requestType === REQUEST_TYPES.PURCHASE ||
        req.requestType === 'purchase' ||
        req.requestType === 'Purchase Order') {
        return true;
    }
    if (req.requestType === REQUEST_TYPES.REQUISITION ||
        req.requestType === 'requisition' ||
        req.requestType === 'Requisition') {
        return false;
    }
    return req.isRestockOrder === true ||
           req.department === 'Store' ||
           req.department === 'Purchasing';
}

/** Default hotel white-label configuration */
export const DEFAULT_HOTEL_SETTINGS = {
    hotelName: 'Hotel PO System',
    hotelSubtitle: '',
    currency: 'Birr',
    hotelAddress: '',
    footerNote: 'Official Hotel Procurement & Store Record',
    voucherTheme: 'navy',
    hotelLogoDataUrl: '',
    receivingStoreName: 'Central Store',
    storeLocations: DEFAULT_STORE_LOCATIONS,
    taxLabel: 'VAT',
    defaultTaxRate: 0,
    defaultWhtRate: 0,
    rfqThresholdAmount: 25000,
    approvalTier1Max: 0,
    showEthiopianCalendar: true,
    priceAmendmentTolerancePct: 5,
    budgetIncludeRequisitions: true,
    budgetExcludeStoreRestock: true,
    budgetCarryoverEnabled: false
};

/** Printable PDF voucher color themes (Navy/Gold default or Momona Green/Gold) */
export const VOUCHER_THEMES = {
    navy: {
        id: 'navy',
        label: 'Classic Hotel Navy & Gold',
        primary: [26, 54, 93],
        secondary: [44, 82, 130],
        accent: [191, 167, 111],
        tint: [244, 246, 249],
        grnPrimary: [16, 85, 65],
        grnTint: [240, 249, 245]
    },
    green: {
        id: 'green',
        label: 'Momona Emerald Green & Gold',
        primary: [21, 87, 36],
        secondary: [30, 114, 49],
        accent: [184, 134, 11],
        tint: [240, 247, 242],
        grnPrimary: [21, 87, 36],
        grnTint: [240, 247, 242]
    }
};

export function getVoucherPalette(themeId = 'navy') {
    return themeId === 'green' ? VOUCHER_THEMES.green : VOUCHER_THEMES.navy;
}

/** Validates an optional inline base64 logo data URL stored in settings/general */
export function isSafeLogoDataUrl(val) {
    if (!val) return true;
    if (typeof val !== 'string' || val.length > 250000) return false;
    return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
}

/** Formats a linked voucher code (SRV, SIV, PR, PO, GRN, WO, JCC, RSN, STV) from sequential requestNumber or doc ID */
export function getDisplayVoucherCode(req, kind = '') {
    const rawNum = String(req?.requestNumber || '').trim();
    const k = String(kind || '').trim().toUpperCase();
    const m = rawNum.match(/^(PO|REQ|SRV|SIV|PR|GRN|WO|JCC|RSN|STV)-(\d{4}-\d+)$/i);
    if (m) {
        return `${k || m[1].toUpperCase()}-${m[2]}`;
    }
    const shortId = String(req?.id || '00000000').substring(0, 8).toUpperCase();
    return k ? `${k}-${shortId}` : `#${shortId}`;
}

/** Returns a concise display item code / SKU for official voucher tables */
export function formatItemCode(invItem = null, reqItem = null) {
    const explicit = String(reqItem?.itemCode || invItem?.sku || invItem?.itemCode || invItem?.code || '').trim();
    if (explicit) return explicit;
    const invId = String(invItem?.id || reqItem?.itemId || '').trim();
    if (invId) return invId.substring(0, 6).toUpperCase();
    return '—';
}

/** Computes GRN Subtotal / Discount / VAT / Grand Total based on accepted delivered quantities */
export function computeGrnFinancials(req = {}) {
    const items = Array.isArray(req?.items) ? req.items : [];
    const acceptedItems = items.map(it => ({
        quantity: Math.max(0, Number(it?.receivedQuantity || 0)),
        price: Number((Number(it?.actualPrice || 0) > 0 ? it.actualPrice : it?.price) || 0)
    }));
    const orderedGross = items.reduce((sum, it) => {
        if (it?.notPurchased) return sum;
        const unitP = Number((Number(it?.actualPrice || 0) > 0 ? it.actualPrice : it?.price) || 0);
        return sum + Math.max(0, Number(it?.quantity || 0)) * unitP;
    }, 0);
    const acceptedGross = acceptedItems.reduce((sum, it) => sum + it.quantity * it.price, 0);
    const rawDiscount = Math.max(0, Number(req?.discountAmount || 0));
    const ratio = orderedGross > 0 ? Math.min(1, acceptedGross / orderedGross) : 0;
    const proportionalDiscount = roundQty(rawDiscount * ratio, 2);
    const totals = computeRequestTotals({
        items: acceptedItems,
        taxRate: Math.max(0, Number(req?.taxRate || 0)),
        discountAmount: proportionalDiscount,
        taxIncluded: Boolean(req?.taxIncluded)
    });
    return {
        subtotal: totals.subtotal,
        discountAmount: totals.discountAmount,
        taxRate: totals.taxRate,
        taxIncluded: totals.taxIncluded,
        taxLabel: req?.taxLabel || 'VAT',
        taxAmount: totals.taxAmount,
        grandTotal: totals.totalCost
    };
}

/** Request statuses considered approved / committed for budgets and purchasing metrics */
export const COMMITTED_STATUSES = ['Approved', 'Qty Consent Pending', 'Amendment Pending', 'Ordered', 'Partially Issued', 'Issued', 'Partially Received', 'Received', 'Completed'];

/** All lifecycle statuses across Flow A, Flow B, and Flow C */
export const ALL_REQUEST_STATUSES = ['Pending', 'MD Approval Pending', 'Qty Consent Pending', 'Amendment Pending', 'Approved', 'Ordered', 'Partially Issued', 'Issued', 'Partially Received', 'Received', 'Completed', 'Rejected', 'Cancelled'];

/**
 * Returns the true financial value of a request (actual invoiced total if received/amended, else totalCost).
 */
export function getEffectiveRequestCost(req) {
    if (!req) return 0;
    const raw = req.actualTotalCost !== undefined && req.actualTotalCost !== null
        ? req.actualTotalCost
        : req.totalCost;
    const num = Number(raw);
    return Number.isFinite(num) ? roundQty(num, 2) : 0;
}

/**
 * Returns true when a PO replenishes Central Store shelves (not bought directly for a department's immediate use).
 * Central Store restock POs should not charge individual operating department budgets (departments get charged when issuing from Store).
 */
export function isStoreRestockPO(req) {
    if (!req || !isPurchaseRequest(req)) return false;
    return req.isRestockOrder === true || req.forDepartmentUse === false || req.department === 'Store';
}

/**
 * Returns whether a request counts against monthly department budgets under active hotel settings.
 */
export function isBudgetCountableRequest(req, settings = {}) {
    if (!req || !COMMITTED_STATUSES.includes(req.status)) return false;
    const isExt = isExternalOrder(req);
    if (settings && settings.budgetIncludeRequisitions === false && !isExt) {
        return false;
    }
    if (isPurchaseRequest(req) && settings && settings.budgetExcludeStoreRestock !== false && isStoreRestockPO(req)) {
        return false;
    }
    return true;
}

/**
 * Finds Service / Maintenance Orders with nextServiceDue overdue or approaching within withinDays.
 * Zero extra Firestore reads — runs purely over cached requests.
 */
export function computeUpcomingServiceRenewals(requests = [], { withinDays = 30, refDate = new Date() } = {}) {
    const todayIso = getLocalDateIsoString(refDate);
    const todayMs = new Date(`${todayIso}T00:00:00`).getTime();
    const out = [];
    const seen = new Set();
    for (const req of (Array.isArray(requests) ? requests : [])) {
        if (!req || !isServiceRequest(req)) continue;
        if (['Rejected', 'Cancelled'].includes(req.status) || req.archived === true) continue;
        const due = String(req.nextServiceDue || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) continue;
        const key = req.id || `${req.assetReference || ''}-${due}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const dueMs = new Date(`${due}T00:00:00`).getTime();
        if (Number.isNaN(dueMs)) continue;
        const daysUntilDue = Math.round((dueMs - todayMs) / 86400000);
        if (daysUntilDue <= withinDays) {
            out.push({
                id: req.id,
                ref: getDisplayRequestRef(req),
                serviceCategory: req.serviceCategory || 'Service',
                serviceType: req.serviceType || 'Maintenance',
                assetReference: req.assetReference || req.items?.[0]?.name || 'Asset',
                department: req.department || '',
                supplier: req.supplier || '',
                nextServiceDue: due,
                nextMileage: req.nextMileage || '',
                daysUntilDue,
                isOverdue: daysUntilDue < 0
            });
        }
    }
    return out.sort((a, b) => a.daysUntilDue - b.daysUntilDue);
}

/**
 * Evaluates a Purchasing price amendment relative to the approved estimate and configured threshold.
 */
export function evaluatePriceAmendment({
    originalTotal = 0,
    amendedTotal = 0,
    tolerancePct = 5,
    budgetImpact = null,
    hasUnquotedItems = false
} = {}) {
    const orig = roundQty(Math.max(0, Number(originalTotal) || 0), 2);
    const next = roundQty(Math.max(0, Number(amendedTotal) || 0), 2);
    const deltaAmount = roundQty(next - orig, 2);
    const isChanged = Math.abs(deltaAmount) > 0.009;
    const isIncrease = deltaAmount > 0.009;
    const deltaPct = orig > 0 ? roundQty((deltaAmount / orig) * 100, 2) : (isIncrease ? 100 : 0);
    const limit = Math.max(0, Number(tolerancePct) || 0);
    const exceedsTolerance = isIncrease && (orig <= 0 || deltaPct > (limit + 0.001));
    const causesNewOverrun = Boolean(isIncrease && budgetImpact && budgetImpact.hasBudget && budgetImpact.wouldExceed);
    const hasFirstTimeQuotes = Boolean(hasUnquotedItems && next > 0.009);
    return {
        originalTotal: orig,
        amendedTotal: next,
        deltaAmount,
        deltaPct,
        isChanged,
        isIncrease,
        tolerancePct: limit,
        exceedsTolerance,
        causesNewOverrun,
        hasFirstTimeQuotes,
        requiresReapproval: exceedsTolerance || causesNewOverrun || hasFirstTimeQuotes
    };
}

/**
 * Evaluates a PO line item when Purchasing switches the purchase unit (e.g. Liter -> Box or Pcs)
 * and/or orders more or fewer equivalent base units than originally approved.
 */
export function evaluatePoOrderLineVariance({
    approvedQty = 0,
    approvedUnit = 'Each',
    orderedQty = 0,
    purchaseUnit = '',
    conversionFactor = 1,
    approvedBaseFactor = 1
} = {}) {
    const cleanApprovedUnit = String(approvedUnit || 'Each').trim() || 'Each';
    const cleanPurchaseUnit = String(purchaseUnit || cleanApprovedUnit).trim() || cleanApprovedUnit;
    const baseFactor = Number.isFinite(Number(approvedBaseFactor)) && Number(approvedBaseFactor) > 0
        ? Number(approvedBaseFactor)
        : 1;
    const sameUnit = cleanPurchaseUnit.toLowerCase() === cleanApprovedUnit.toLowerCase();
    const safeFactor = sameUnit
        ? 1
        : (Number.isFinite(Number(conversionFactor)) && Number(conversionFactor) > 0 ? Number(conversionFactor) : 1);
    const approvedBaseQty = roundQty(Math.max(0, Number(approvedQty) || 0) * baseFactor, 3);
    const safeOrderedQty = roundQty(Math.max(0, Number(orderedQty) || 0), 3);
    const equivalentBaseQty = roundQty(safeOrderedQty * safeFactor, 3);
    const deltaBaseQty = roundQty(equivalentBaseQty - approvedBaseQty, 3);
    const unitChanged = !sameUnit;
    const isShortage = deltaBaseQty < -0.0001;
    const isOverPurchase = deltaBaseQty > 0.0001;
    return {
        approvedUnit: cleanApprovedUnit,
        purchaseUnit: cleanPurchaseUnit,
        conversionFactor: roundQty(safeFactor, 4),
        approvedBaseQty,
        orderedQty: safeOrderedQty,
        equivalentBaseQty,
        deltaBaseQty,
        unitChanged,
        isShortage,
        isOverPurchase
    };
}

/**
 * Converts a user-entered conversion quantity expressed in `factorUnit` (e.g. 500 Gram or 250 ml)
 * into the item's base/inventory unit (e.g. 0.5 Kg or 0.25 Liter) for exact stock math.
 */
export function resolveFactorToBaseUnit(rawFactor, factorUnit, baseUnit, packageSize = 1) {
    const cleanFactorUnit = String(factorUnit || baseUnit || 'Each').trim() || 'Each';
    const cleanBaseUnit = String(baseUnit || cleanFactorUnit).trim() || cleanFactorUnit;
    const val = Number.isFinite(Number(rawFactor)) && Number(rawFactor) > 0 ? Number(rawFactor) : 1;
    const isSame = cleanFactorUnit.toLowerCase() === cleanBaseUnit.toLowerCase();
    if (isSame) {
        return { factorUnit: cleanFactorUnit, baseUnit: cleanBaseUnit, factorValue: roundQty(val, 4), effectiveFactor: roundQty(val, 4), converted: false };
    }
    const mult = getUnitConversionFactor(cleanFactorUnit, cleanBaseUnit, packageSize);
    const effective = roundQty(val * (mult > 0 ? mult : 1), 6);
    return {
        factorUnit: cleanFactorUnit,
        baseUnit: cleanBaseUnit,
        factorValue: roundQty(val, 4),
        effectiveFactor: effective > 0 ? effective : roundQty(val, 4),
        converted: true
    };
}

/**
 * Returns the effective approved base-unit multiplier for a PO line item.
 * Prevents already GM-approved amendment/over-purchase POs from being flagged as over-purchased again.
 */
export function getEffectiveApprovedBaselineFactor(item = {}, req = {}) {
    const storedApproved = Number(item?.approvedBaseFactor) > 0 ? Number(item.approvedBaseFactor) : 1;
    const convFactor = Number(item?.conversionFactor) > 0 ? Number(item.conversionFactor) : storedApproved;
    if (req?.amendmentApprovedAt && (item?.overPurchased || item?.unitChanged || convFactor > storedApproved + 0.0001)) {
        return convFactor;
    }
    return storedApproved;
}

/**
 * Promotes GM-approved amendment PO items to the new approved baseline while keeping
 * originalRequestedQuantity and originalUnit intact for audit history.
 */
export function promoteApprovedAmendmentItems(items = []) {
    return (Array.isArray(items) ? items : []).map(item => {
        if (!item || item.notPurchased) return { ...item };
        const curUnit = String(item.unit || item.originalUnit || 'Each').trim() || 'Each';
        const baseUnit = String(item.baseUnit || item.originalUnit || curUnit).trim() || curUnit;
        const convFactor = Number(item.conversionFactor) > 0
            ? Number(item.conversionFactor)
            : (Number(item.approvedBaseFactor) > 0 ? Number(item.approvedBaseFactor) : 1);
        const qty = Math.max(0, Number(item.quantity || 0));
        return {
            ...item,
            originalRequestedQuantity: Number(item.originalRequestedQuantity ?? qty),
            originalUnit: item.originalUnit || curUnit,
            baseUnit,
            approvedBaseFactor: convFactor,
            equivalentBaseQuantity: roundQty(qty * convFactor, 3),
            overPurchased: false,
            unitChanged: false
        };
    });
}

/**
 * Resolves a single PO line item during Place Purchase Order, separating
 * "Not Bought" (skipped) rows from active purchased rows while preserving reference prices.
 */
export function resolvePoLineSelection({
    item = {},
    req = null,
    isBought = true,
    rawOrderedQty = null,
    purchaseUnit = '',
    rawFactor = 1,
    factorUnit = '',
    quotedPrice = null
} = {}) {
    const approvedQty = Number(item.quantity || 0);
    const origUnit = String(item.originalUnit || item.unit || 'Each').trim() || 'Each';
    const baseUnit = String(item.baseUnit || origUnit).trim() || origUnit;
    const approvedBaseFactor = getEffectiveApprovedBaselineFactor(item, req);
    const pkgSize = Number(item.packageSize || 1);
    const parsedQty = rawOrderedQty === null || rawOrderedQty === undefined || rawOrderedQty === ''
        ? null
        : Number(rawOrderedQty);
    const effectiveBought = Boolean(isBought) && (parsedQty === null || !Number.isFinite(parsedQty) || parsedQty > 0.0001);
    const prevRefPrice = Math.max(0, Number(item.price || 0));

    if (!effectiveBought) {
        const lineEval = evaluatePoOrderLineVariance({
            approvedQty,
            approvedUnit: baseUnit,
            orderedQty: 0,
            purchaseUnit: origUnit,
            conversionFactor: approvedBaseFactor,
            approvedBaseFactor
        });
        return {
            notPurchased: true,
            origUnit,
            baseUnit,
            approvedBaseFactor,
            resolvedConv: {
                factorUnit: baseUnit,
                baseUnit,
                factorValue: approvedBaseFactor,
                effectiveFactor: approvedBaseFactor,
                converted: false
            },
            lineEval: { ...lineEval, unitChanged: false, isOverPurchase: false },
            unitPrice: prevRefPrice,
            lineTotal: 0
        };
    }

    const cleanPurchaseUnit = (purchaseUnit && String(purchaseUnit).trim()) ? String(purchaseUnit).trim() : origUnit;
    const chosenFactorUnit = (factorUnit && String(factorUnit).trim()) ? String(factorUnit).trim() : baseUnit;
    const resolvedConv = resolveFactorToBaseUnit(rawFactor, chosenFactorUnit, baseUnit, pkgSize);
    const orderedQty = parsedQty !== null && Number.isFinite(parsedQty)
        ? Math.max(0, parsedQty)
        : approvedQty;
    const lineEval = evaluatePoOrderLineVariance({
        approvedQty,
        approvedUnit: baseUnit,
        orderedQty,
        purchaseUnit: cleanPurchaseUnit,
        conversionFactor: resolvedConv.effectiveFactor,
        approvedBaseFactor
    });
    const parsedPrice = quotedPrice === null || quotedPrice === undefined || quotedPrice === ''
        ? null
        : Number(quotedPrice);
    const unitPrice = parsedPrice !== null && Number.isFinite(parsedPrice)
        ? Math.max(0, parsedPrice)
        : prevRefPrice;

    return {
        notPurchased: false,
        origUnit,
        baseUnit,
        approvedBaseFactor,
        resolvedConv,
        lineEval,
        unitPrice,
        lineTotal: roundQty(lineEval.orderedQty * unitPrice, 2)
    };
}

/**
 * Extracts distinct vendor assignments across a PO's line items (falling back to top-level PO supplier).
 */
export function extractRequestVendors(req = {}) {
    const map = new Map();
    const items = Array.isArray(req?.items) ? req.items : [];
    const fallbackName = (req?.supplier || '').trim();
    const fallbackId = (req?.vendorId || '').trim();

    items.forEach(item => {
        const name = (item?.supplier || fallbackName).trim();
        if (!name) return;
        const vid = (item?.vendorId || (name === fallbackName ? fallbackId : '')).trim();
        const key = `${vid}::${name.toLowerCase()}`;
        const qty = Number(item?.quantity || 0);
        const price = Number((item?.actualPrice > 0 ? item.actualPrice : item?.price) || 0);
        const existing = map.get(key) || { vendorId: vid, name, itemCount: 0, subtotal: 0 };
        existing.itemCount += 1;
        existing.subtotal = roundQty(existing.subtotal + (qty * price), 2);
        if (!existing.vendorId && vid) existing.vendorId = vid;
        map.set(key, existing);
    });

    if (map.size === 0 && fallbackName) {
        map.set(`${fallbackId}::${fallbackName.toLowerCase()}`, {
            vendorId: fallbackId,
            name: fallbackName,
            itemCount: items.length,
            subtotal: roundQty(Number(req?.totalCost || 0), 2)
        });
    }
    return Array.from(map.values());
}

/**
 * Determines whether a Purchase Request was requested by a non-Store department for direct department use.
 */
export function isDepartmentDirectPurchase(req = {}) {
    if (!req || !isPurchaseRequest(req)) return false;
    if (typeof req.forDepartmentUse === 'boolean') return req.forDepartmentUse;
    const dept = String(req.department || '').trim();
    return Boolean(dept && dept !== 'Store' && dept !== 'Purchasing' && req.isRestockOrder !== true);
}

/**
 * Normalizes legacy role aliases and whitespace/casing variants (e.g., 'Store Keeper' / 'Store' -> 'Storekeeper').
 */
export function normalizeRole(role) {
    const clean = String(role || '').trim();
    if (!clean) return 'User';
    const lower = clean.toLowerCase();
    if (lower === 'store keeper' || lower === 'storekeeper' || lower === 'store_keeper' || lower === 'store') {
        return 'Storekeeper';
    }
    const exactRole = ROLES.find(r => r.toLowerCase() === lower);
    return exactRole || clean;
}

/** Returns true for built-in roles that cannot be removed or unchecked. */
export function isProtectedSystemRole(role) {
    return normalizeRole(role) === 'System Administrator';
}

/** Compact display label for role columns, chips, and badges. */
export function buildShortRoleLabel(role) {
    const clean = String(role || '').trim();
    if (!clean) return 'Role';
    const map = {
        'System Administrator': 'Admin',
        'General Manager': 'GM',
        'Finance Manager': 'Finance Mgr',
        'Information Technology': 'IT',
        'Food&Beverage': 'F&B'
    };
    return map[clean] || clean;
}

/** Resolves deduplicated active role list, always placing System Administrator last. */
export function resolveActiveRoles(customRoles = null, fallbackRoles = ROLES) {
    const source = Array.isArray(customRoles) && customRoles.length > 0 ? customRoles : fallbackRoles;
    const seen = new Set();
    const out = [];
    for (const raw of source) {
        const clean = normalizeRole(raw);
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key) || clean === 'System Administrator') continue;
        seen.add(key);
        out.push(clean);
    }
    out.push('System Administrator');
    return out;
}

/**
 * Builds an updated roles + permissions map replacing the generic 'User' role column
 * with every active hotel department (deduplicating Store -> Storekeeper & Purchasing).
 * Retains fallback 'User' permissions so existing accounts are never locked out before migration.
 */
export function buildDepartmentRolesReplacement({ currentRoles = ROLES, departments = [], currentPermissions = {} } = {}) {
    const baseUserPerms = Array.isArray(currentPermissions?.['User']) && currentPermissions['User'].length > 0
        ? [...currentPermissions['User']]
        : [...(DEFAULT_ROLE_PERMISSIONS['User'] || ['create_request'])];
    const withoutUser = resolveActiveRoles(currentRoles).filter(r => r !== 'User' && r !== 'System Administrator');
    const seen = new Set(withoutUser.map(r => r.toLowerCase()));
    const addedDeptRoles = [];

    for (const rawDept of (Array.isArray(departments) ? departments : [])) {
        const deptName = normalizeRole(rawDept);
        if (!deptName || deptName === 'System Administrator') continue;
        const key = deptName.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        addedDeptRoles.push(deptName);
    }

    const nextRoles = [...addedDeptRoles, ...withoutUser, 'System Administrator'];
    const nextPermissions = { ...(currentPermissions || {}) };
    addedDeptRoles.forEach(r => {
        if (!Array.isArray(nextPermissions[r])) {
            nextPermissions[r] = [...baseUserPerms];
        }
    });
    if (!Array.isArray(nextPermissions['User'])) {
        nextPermissions['User'] = [...baseUserPerms];
    }
    nextPermissions['System Administrator'] = AVAILABLE_PERMISSIONS.map(p => p.id);
    return { roles: nextRoles, permissions: nextPermissions, addedDeptRoles };
}

/**
 * Escapes HTML special characters to prevent Stored XSS when rendering into innerHTML.
 * @param {*} value Untrusted text or number
 * @returns {string} HTML-safe string
 */
export function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Formats a CSV cell safely, mitigating CSV formula injection (=, +, -, @, tab, CR)
 * while preserving ordinary negative numbers.
 * @param {*} val Cell value
 * @returns {string} Escaped CSV field
 */
export function safeCsvCell(val) {
    let str = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(str) && !/^-\d+(\.\d+)?$/.test(str)) {
        str = `'${str}`;
    }
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

/**
 * Rounds quantities cleanly to avoid IEEE-754 floating point drift.
 */
export function roundQty(val, decimals = 3) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    const factor = 10 ** decimals;
    return Math.round(n * factor) / factor;
}

/**
 * Formats currency consistently using the configured hotel currency label.
 */
export function formatMoney(amount, currency = 'Birr') {
    const num = Number(amount);
    const safeNum = Number.isFinite(num) ? num : 0;
    return `${currency || 'Birr'} ${safeNum.toFixed(2)}`;
}

/**
 * Debounces rapid UI events (e.g., live search typing on mobile) so rendering never lags.
 */
export function debounce(fn, delayMs = 150) {
    let timer = null;
    return function debounced(...args) {
        clearTimeout(timer);
        timer = setTimeout(() => fn.apply(this, args), delayMs);
    };
}

/** Canonical hotel department aliases so user departments match inventory categories consistently */
const DEPT_CANONICAL_ALIASES = {
    foodandbeverage: 'fnb',
    foodbeverage: 'fnb',
    fandb: 'fnb',
    fb: 'fnb',
    frontoffice: 'frontdesk',
    frontdesk: 'frontdesk',
    fom: 'frontdesk',
    reception: 'frontdesk',
    humanresource: 'hr',
    humanresorce: 'hr',
    hr: 'hr',
    informationtechnology: 'it',
    it: 'it',
    maintenance: 'maintenance',
    engineering: 'maintenance',
    spa: 'spa',
    wellness: 'spa',
    housekeeping: 'housekeeping',
    hk: 'housekeeping',
    laundry: 'housekeeping',
    kitchen: 'kitchen',
    security: 'security',
    finance: 'finance',
    office: 'office',
    store: 'store',
    purchasing: 'purchasing',
    management: 'management',
    generalmanager: 'management',
    other: 'other'
};

export function normalizeDepartmentKey(dept) {
    const cleaned = String(dept || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!cleaned) return '';
    return DEPT_CANONICAL_ALIASES[cleaned] || cleaned;
}

/**
 * Returns true if an inventory item's category belongs to the user's department.
 */
export function doesInventoryMatchDepartment(item, userDepartment) {
    const itemCatKey = normalizeDepartmentKey(item?.category || '');
    const deptKey = normalizeDepartmentKey(userDepartment);
    if (!itemCatKey || !deptKey) return false;
    return itemCatKey === deptKey;
}

/**
 * Builds deduplicated database-enforced audience tags for a notification document's `visibleTo` array.
 * - Personal alerts (`recipientUserId`) are strictly limited to `['uid:<userId>']`.
 * - Broadcast alerts (`recipientRole === 'All'`) expand to every canonical role so clients only need
 *   two simple `array-contains` queries (`uid:<id>` and `role:<normRole>`).
 */
export function buildNotificationAudience({ recipientRole = null, recipientRoles = null, recipientUserId = null } = {}) {
    if (recipientUserId) {
        return [`uid:${String(recipientUserId).trim()}`];
    }
    const tags = new Set();
    if (Array.isArray(recipientRoles)) {
        recipientRoles.forEach(r => {
            const clean = String(r || '').trim();
            if (!clean) return;
            if (clean === 'All') ROLES.forEach(role => tags.add(`role:${normalizeRole(role)}`));
            else tags.add(`role:${normalizeRole(clean)}`);
        });
    }
    if (recipientRole) {
        const clean = String(recipientRole).trim();
        if (clean === 'All') ROLES.forEach(role => tags.add(`role:${normalizeRole(role)}`));
        else if (clean) tags.add(`role:${normalizeRole(clean)}`);
    }
    if (tags.size === 0) {
        tags.add('role:General Manager');
        tags.add('role:System Administrator');
    }
    return Array.from(tags);
}

/**
 * Returns true if a notification belongs to the signed-in user without leaking other departments' alerts.
 * Personal notifications (with recipientUserId) are visible ONLY to that recipient.
 */
export function isNotificationVisibleToUser(notif, { userId, userRole, userDepartment } = {}) {
    if (!notif || !userId) return false;
    if (notif.recipientUserId) {
        return notif.recipientUserId === userId;
    }
    const normRole = normalizeRole(userRole);
    if (notif.recipientDepartment && normRole !== 'System Administrator') {
        if (!doesInventoryMatchDepartment({ category: notif.recipientDepartment }, userDepartment)) {
            return false;
        }
    }
    if (normRole === 'System Administrator') return true;
    if (Array.isArray(notif.visibleTo) && notif.visibleTo.length > 0) {
        return notif.visibleTo.includes(`uid:${userId}`) || notif.visibleTo.includes(`role:${normRole}`) || notif.visibleTo.includes('role:All');
    }
    if (notif.recipientRole && normalizeRole(notif.recipientRole) === normRole) return true;
    if (Array.isArray(notif.recipientRoles) && notif.recipientRoles.some(r => normalizeRole(r) === normRole)) return true;
    if (notif.recipientRole === 'All' && (!Array.isArray(notif.recipientRoles) || notif.recipientRoles.length === 0)) {
        return true;
    }
    return false;
}

/**
 * Resolves the locked single Store unit for an existing inventory item when defined,
 * preventing mismatched requests (e.g. requesting 'mg' or 'Other' when stored in 'Kg').
 */
export function getLockedStoreUnit(invItem) {
    const raw = String(invItem?.unit || '').trim();
    return raw || '';
}

/**
 * Checks whether a requested unit is valid for a Store inventory item (strictly same unit when defined).
 */
export function isUnitValidForStoreItem(requestedUnit, invItem) {
    const storeUnit = getLockedStoreUnit(invItem);
    if (!storeUnit) return Boolean(String(requestedUnit || '').trim());
    return String(requestedUnit || '').trim().toLowerCase() === storeUnit.toLowerCase();
}

/**
 * Resolves the authoritative unit price for a requested item.
 * Department Requisitions are strictly locked to the Store catalog price (cannot be overridden).
 */
export function resolveRequestItemUnitPrice({ submittedPrice = 0, invItem = null, isRequisition = false, priceUnknown = false } = {}) {
    if (isRequisition) {
        if (!invItem) return 0;
        const catalogPrice = Number(invItem.price);
        return Number.isFinite(catalogPrice) && catalogPrice >= 0 ? catalogPrice : 0;
    }
    if (priceUnknown) return 0;
    const raw = Number(submittedPrice);
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
}

/**
 * Formats a Date into a local calendar YYYY-MM-DD string (avoids UTC midnight day shifts).
 */
export function getLocalDateIsoString(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return '';
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Returns true if dateStr (YYYY-MM-DD) is a valid calendar date on or after today's local date.
 */
export function isRequiredByDateValid(dateStr, refDate = new Date()) {
    const raw = String(dateStr || '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!m) return false;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const parsed = new Date(year, month - 1, day);
    if (parsed.getFullYear() !== year || (parsed.getMonth() + 1) !== month || parsed.getDate() !== day) {
        return false;
    }
    const todayIso = getLocalDateIsoString(refDate);
    return Boolean(todayIso && raw >= todayIso);
}

/**
 * Builds YYYY-MM-DD preset range strings in local calendar time ('today', '7d', 'month', 'prev_month').
 */
export function getPresetDateRangeIso(preset = 'month', refDate = new Date()) {
    const base = refDate instanceof Date ? new Date(refDate.getTime()) : new Date(refDate);
    if (Number.isNaN(base.getTime())) return { fromDate: '', toDate: '' };
    const toDate = getLocalDateIsoString(base);

    if (preset === 'today') {
        return { fromDate: toDate, toDate };
    }
    if (preset === '7d') {
        const start = new Date(base.getFullYear(), base.getMonth(), base.getDate() - 6);
        return { fromDate: getLocalDateIsoString(start), toDate };
    }
    if (preset === '30d') {
        const start = new Date(base.getFullYear(), base.getMonth(), base.getDate() - 29);
        return { fromDate: getLocalDateIsoString(start), toDate };
    }
    if (preset === 'prev_month') {
        const firstPrev = new Date(base.getFullYear(), base.getMonth() - 1, 1);
        const lastPrev = new Date(base.getFullYear(), base.getMonth(), 0);
        return { fromDate: getLocalDateIsoString(firstPrev), toDate: getLocalDateIsoString(lastPrev) };
    }
    const firstCur = new Date(base.getFullYear(), base.getMonth(), 1);
    return { fromDate: getLocalDateIsoString(firstCur), toDate };
}

/**
 * Validates user-supplied From / To YYYY-MM-DD strings and returns exact local day boundaries
 * plus span guard so queries never run unbounded across years on the Spark plan.
 */
export function validateDateRangeBounds(fromDate, toDate, { maxDays = 366 } = {}) {
    const parseParts = (str) => {
        const raw = String(str || '').trim();
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
        if (!m) return null;
        const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
        const dt = new Date(y, mo - 1, d);
        if (dt.getFullYear() !== y || (dt.getMonth() + 1) !== mo || dt.getDate() !== d) return null;
        return { raw, start: new Date(y, mo - 1, d, 0, 0, 0, 0), end: new Date(y, mo - 1, d, 23, 59, 59, 999) };
    };

    const pFrom = parseParts(fromDate);
    const pTo = parseParts(toDate);
    if (!pFrom || !pTo) {
        return { valid: false, error: 'Please select both From Date and To Date.' };
    }
    if (pFrom.start.getTime() > pTo.start.getTime()) {
        return { valid: false, error: 'From Date cannot be later than To Date.' };
    }
    const spanDays = Math.round((pTo.start.getTime() - pFrom.start.getTime()) / 86400000) + 1;
    if (maxDays > 0 && spanDays > maxDays) {
        return { valid: false, error: `Date range cannot exceed ${maxDays} days to stay within Firestore Spark read limits.` };
    }
    return {
        valid: true,
        error: '',
        fromDate: pFrom.raw,
        toDate: pTo.raw,
        startDate: pFrom.start,
        endDate: pTo.end,
        spanDays
    };
}

/**
 * Resolves a JS timestamp in ms from Firestore Timestamp, Date, ISO string, or null.
 */
function resolveCreatedMs(record) {
    const ts = record?.createdAt ?? record?.timestamp;
    if (!ts) return null;
    if (typeof ts.toDate === 'function') return ts.toDate().getTime();
    if (typeof ts.seconds === 'number') return ts.seconds * 1000;
    if (ts instanceof Date) return ts.getTime();
    const ms = Date.parse(String(ts));
    return Number.isFinite(ms) ? ms : null;
}

/**
 * Filters requests or movement records inclusively within [fromDate, toDate] local calendar days.
 */
export function filterRequestsByDateRange(records = [], fromDate, toDate) {
    const bounds = validateDateRangeBounds(fromDate, toDate, { maxDays: 3660 });
    if (!bounds.valid) return [];
    const startMs = bounds.startDate.getTime();
    const endMs = bounds.endDate.getTime();
    return (records || []).filter(r => {
        if (!r) return false;
        const ms = resolveCreatedMs(r);
        if (ms === null) return false;
        return ms >= startMs && ms <= endMs;
    });
}

/**
 * Builds the exact Firestore update payload for cancelling a request.
 * Only attaches shortage resolution fields on Qty Consent Pending so Pending cancellations
 * satisfy Firestore's strict affectedKeys() allowlist for regular creators.
 */
export function buildCancelRequestPayload({ status, userId, userEmail = '', nowToken = null } = {}) {
    if (status === 'Qty Consent Pending') {
        return {
            status: 'Cancelled',
            shortagePending: false,
            shortageConsentDecision: 'Cancelled by Requester',
            shortageDecidedBy: userId,
            shortageDecidedByEmail: userEmail,
            shortageDecidedAt: nowToken,
            cancelledAt: nowToken,
            cancelledBy: userId
        };
    }
    return {
        status: 'Cancelled',
        cancelledAt: nowToken,
        cancelledBy: userId
    };
}

/**
 * Computes line-item subtotal, clamped discount, VAT/tax amount (inclusive or exclusive), and grand total cleanly.
 * When taxIncluded is true (unmarked default on POs), entered item prices already include VAT so totalCost = taxableAmount
 * and taxAmount reports the VAT portion contained inside that total.
 */
export function computeRequestTotals({ items = [], taxRate = 0, discountAmount = 0, taxIncluded = false } = {}) {
    const subtotal = roundQty(
        (items || []).reduce((acc, it) => acc + ((Number(it?.price) || 0) * (Number(it?.quantity) || 0)), 0),
        2
    );
    const clampedDiscount = roundQty(Math.min(subtotal, Math.max(0, Number(discountAmount) || 0)), 2);
    const taxableAmount = roundQty(Math.max(0, subtotal - clampedDiscount), 2);
    const safeTaxRate = roundQty(Math.max(0, Math.min(100, Number(taxRate) || 0)), 2);
    if (taxIncluded) {
        const netBeforeVat = safeTaxRate > 0
            ? roundQty(taxableAmount / (1 + (safeTaxRate / 100)), 2)
            : taxableAmount;
        const includedTaxAmount = roundQty(Math.max(0, taxableAmount - netBeforeVat), 2);
        return {
            subtotal,
            discountAmount: clampedDiscount,
            taxRate: safeTaxRate,
            taxIncluded: true,
            taxAmount: includedTaxAmount,
            totalCost: taxableAmount
        };
    }
    const taxAmount = roundQty(taxableAmount * (safeTaxRate / 100), 2);
    const totalCost = roundQty(taxableAmount + taxAmount, 2);
    return { subtotal, discountAmount: clampedDiscount, taxRate: safeTaxRate, taxIncluded: false, taxAmount, totalCost };
}

/**
 * Filters requests to those created within the reference calendar month (resets on the 1st of every month).
 */
export function filterRequestsByMonth(requests = [], refDate = new Date()) {
    const targetYear = refDate.getFullYear();
    const targetMonth = refDate.getMonth();
    return (requests || []).filter(r => {
        if (!r) return false;
        const ts = r.createdAt;
        if (!ts) return true; // optimistic locally queued request awaiting serverTimestamp
        let d = null;
        if (typeof ts.toDate === 'function') d = ts.toDate();
        else if (typeof ts.seconds === 'number') d = new Date(ts.seconds * 1000);
        else if (ts instanceof Date) d = ts;
        else {
            const ms = Date.parse(String(ts));
            if (Number.isFinite(ms)) d = new Date(ms);
        }
        if (!d || Number.isNaN(d.getTime())) return false;
        return d.getFullYear() === targetYear && d.getMonth() === targetMonth;
    });
}

export const I18N_DICT = {
    en: {
        dashboard: 'Dashboard',
        'new-request': 'New Request',
        'my-requests': 'My Requests',
        approvals: 'Approvals',
        budgeting: 'Budgeting',
        inventory: 'Inventory & Store',
        vendors: 'Vendors & Suppliers',
        services: 'Services & Assets',
        reports: 'Reports',
        'user-management': 'User Management',
        settings: 'Settings & Roles',
        logout: 'Logout'
    },
    am: {
        dashboard: 'ዳሽቦርድ',
        'new-request': 'አዲስ ጥያቄ',
        'my-requests': 'የእኔ ጥያቄዎች',
        approvals: 'ማጽደቂያዎች',
        budgeting: 'በጀት',
        inventory: 'መጋዘን እና ንብረት',
        vendors: 'አቅራቢዎች',
        services: 'አገልግሎቶች እና ንብረቶች',
        reports: 'ሪፖርቶች',
        'user-management': 'ተጠቃሚዎች',
        settings: 'ቅንብሮች እና ሚናዎች',
        logout: 'ውጣ'
    }
};

export function t(key, lang = 'en') {
    const bucket = I18N_DICT[lang === 'am' ? 'am' : 'en'] || I18N_DICT.en;
    return bucket[key] || I18N_DICT.en[key] || key;
}

export const ETHIOPIAN_MONTHS_EN = [
    'Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit',
    'Megabit', 'Miazia', 'Ginbot', 'Sene', 'Hamle', 'Nehase', 'Pagume'
];
export const ETHIOPIAN_MONTHS_AM = [
    'መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት',
    'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜ'
];

/** Converts a Gregorian Date or YYYY-MM-DD string to Ethiopian Calendar (E.C.) using exact JDN epoch 1723856. */
export function gregorianToEthiopian(dateInput = new Date()) {
    let Y, m, D;
    if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput.trim())) {
        [Y, m, D] = dateInput.trim().split('-').map(Number);
    } else {
        const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
        if (Number.isNaN(d.getTime())) return null;
        Y = d.getFullYear();
        m = d.getMonth() + 1;
        D = d.getDate();
    }
    const a = Math.floor((14 - m) / 12);
    const y = Y + 4800 - a;
    const m2 = m + 12 * a - 3;
    const jdn = D + Math.floor((153 * m2 + 2) / 5) + 365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
    const r = (jdn - 1723856) % 1461;
    const normR = r < 0 ? r + 1461 : r;
    const n = (normR % 365) + 365 * Math.floor(normR / 1460);
    const year = 4 * Math.floor((jdn - 1723856) / 1461) + Math.floor(normR / 365) - Math.floor(normR / 1460);
    const month = Math.floor(n / 30) + 1;
    const day = (n % 30) + 1;
    return {
        year,
        month,
        day,
        monthName: ETHIOPIAN_MONTHS_EN[month - 1] || '',
        monthNameAm: ETHIOPIAN_MONTHS_AM[month - 1] || ''
    };
}

export function formatEthiopianDate(dateInput = new Date(), { lang = 'en' } = {}) {
    const ec = gregorianToEthiopian(dateInput);
    if (!ec) return '';
    if (lang === 'am') return `${ec.monthNameAm} ${ec.day}, ${ec.year} ዓ.ም.`;
    return `${ec.monthName} ${ec.day}, ${ec.year} E.C.`;
}

/** Returns true when an external PO / Service Order exceeds Tier 1 approval limit and requires 2nd-stage MD/Admin sign-off. */
export function needsMdSecondStageApproval(req = {}, approvalTier1Max = 0) {
    const limitVal = Math.max(0, Number(approvalTier1Max) || 0);
    if (limitVal <= 0 || !isExternalOrder(req)) return false;
    return getEffectiveRequestCost(req) > limitVal;
}

/** Computes a 0-100 Vendor Performance Scorecard purely in memory from loaded POs & Service Orders. */
export function computeVendorScorecard(requests = [], vendorIdOrName = '') {
    const target = String(vendorIdOrName || '').trim().toLowerCase();
    if (!target) {
        return { orderCount: 0, completedCount: 0, onTimePct: null, rejectionPct: 0, priceVariancePct: 0, avgLeadDays: null, score: null };
    }
    let orderCount = 0;
    let completedCount = 0;
    let onTimeChecks = 0;
    let onTimeHits = 0;
    let totalRecvQty = 0;
    let totalBadQty = 0;
    let varianceSum = 0;
    let varianceCount = 0;
    let leadSum = 0;
    let leadCount = 0;

    const toDateObj = (v) => {
        if (!v) return null;
        if (typeof v?.toDate === 'function') return v.toDate();
        if (typeof v?.seconds === 'number') return new Date(v.seconds * 1000);
        const d = v instanceof Date ? v : new Date(v);
        return Number.isNaN(d.getTime()) ? null : d;
    };

    for (const r of (Array.isArray(requests) ? requests : [])) {
        if (!r || !isExternalOrder(r) || ['Rejected', 'Cancelled'].includes(r.status)) continue;
        const vendors = extractRequestVendors(r);
        const matches = String(r.vendorId || '').toLowerCase() === target ||
            String(r.supplier || '').trim().toLowerCase() === target ||
            vendors.some(v => String(v.vendorId || '').toLowerCase() === target || String(v.name || '').trim().toLowerCase() === target);
        if (!matches) continue;
        orderCount += 1;

        const isDone = ['Received', 'Partially Issued', 'Issued', 'Completed'].includes(r.status);
        const doneDate = toDateObj(r.lastReceivedAt || r.completionDate || r.completedAt);
        const ordDate = toDateObj(r.orderedAt || r.createdAt);
        if (isDone) completedCount += 1;

        if (doneDate && r.expectedDeliveryDate && /^\d{4}-\d{2}-\d{2}$/.test(String(r.expectedDeliveryDate))) {
            onTimeChecks += 1;
            if (getLocalDateIsoString(doneDate) <= String(r.expectedDeliveryDate)) onTimeHits += 1;
        }
        if (isDone && doneDate && ordDate) {
            const days = Math.max(0, Math.round((doneDate.getTime() - ordDate.getTime()) / 86400000));
            leadSum += days;
            leadCount += 1;
        }
        for (const it of (r.items || [])) {
            const rec = Math.max(0, Number(it?.receivedQuantity || 0));
            const bad = Math.max(0, Number(it?.damagedQuantity || 0)) + Math.max(0, Number(it?.returnedQuantity || 0));
            totalRecvQty += rec;
            totalBadQty += bad;
        }
        const est = Number(r.estimatedTotalCost || 0);
        const eff = getEffectiveRequestCost(r);
        if (est > 0 && eff > 0 && isDone) {
            varianceSum += ((eff - est) / est) * 100;
            varianceCount += 1;
        }
    }

    const onTimePct = onTimeChecks > 0 ? roundQty((onTimeHits / onTimeChecks) * 100, 1) : null;
    const rejectionPct = totalRecvQty > 0 ? roundQty(Math.min(100, (totalBadQty / totalRecvQty) * 100), 1) : 0;
    const priceVariancePct = varianceCount > 0 ? roundQty(varianceSum / varianceCount, 1) : 0;
    const avgLeadDays = leadCount > 0 ? roundQty(leadSum / leadCount, 1) : null;

    let score = null;
    if (orderCount > 0) {
        const otScore = onTimePct !== null ? onTimePct : 80;
        const qualScore = Math.max(0, 100 - rejectionPct * 2);
        const pricePenalty = Math.min(30, Math.max(0, priceVariancePct) * 1.5);
        const priceScore = Math.max(0, 100 - pricePenalty);
        score = Math.round(Math.max(0, Math.min(100, otScore * 0.45 + qualScore * 0.35 + priceScore * 0.20)));
    }
    return { orderCount, completedCount, onTimePct, rejectionPct, priceVariancePct, avgLeadDays, score };
}

/**
 * Generates a unique, human-friendly voucher code when printing Store Shelf Labels.
 */
export function buildVerifyQrUrl(refCode = '', paramName = 'ref') {
    const clean = String(refCode || '').trim();
    if (!clean) return 'https://purchase-70a3f.web.app/';
    return `https://purchase-70a3f.web.app/?${paramName}=${encodeURIComponent(clean)}`;
}

/** Expands a scanned voucher code (e.g. GRN-2026-0005, JCC-2026-0002, SIV-2026-0010) to canonical requestNumber candidates. */
export function parseVoucherRefCandidates(rawRef = '') {
    const clean = String(rawRef || '').trim().toUpperCase();
    if (!clean) return [];
    const set = new Set([clean]);
    const m = clean.match(/^(PO|PR|GRN|REQ|SRV|SIV|RSN|WO|JCC|STV)-(\d{4}-\d+)$/);
    if (m) {
        const [, prefix, tail] = m;
        if (['PR', 'GRN', 'PO', 'RSN'].includes(prefix)) {
            set.add(`PO-${tail}`);
            if (prefix === 'RSN') set.add(`REQ-${tail}`);
        } else if (['SRV', 'SIV', 'REQ'].includes(prefix)) {
            set.add(`REQ-${tail}`);
        } else if (['WO', 'JCC'].includes(prefix)) {
            set.add(`WO-${tail}`);
        }
    }
    return Array.from(set);
}

/**
 * Computes monthly budget spend map keyed by `${YYYY-MM}::${department}`.
 */
export function computeMonthlyBudgetSpendMap(requests = [], hotelSettings = {}) {
    const totals = new Map();
    for (const req of (requests || [])) {
        if (!isBudgetCountableRequest(req, hotelSettings)) continue;
        const dept = String(req?.department || '').trim();
        const ms = resolveCreatedMs(req);
        if (!dept || ms === null) continue;
        const d = new Date(ms);
        const period = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const key = `${period}::${dept}`;
        const prev = totals.get(key) || 0;
        const netReqCost = Math.max(0, getEffectiveRequestCost(req) - Math.max(0, Number(req?.returnedToStoreTotal || 0)));
        totals.set(key, roundQty(prev + netReqCost, 2));
    }
    return totals;
}

/**
 * Builds a clean, safe new-request form draft from an existing request so staff can duplicate
 * or resubmit rejected/cancelled orders while forcing a fresh Required By Date.
 */
export function buildDuplicateRequestDraft(req = {}, { currentUserDepartment = '', canOverrideDept = false } = {}) {
    const isSvc = isServiceRequest(req);
    const isPO = isPurchaseRequest(req);
    const isExt = isPO || isSvc;
    const reqDept = String(req?.department || '').trim();
    const fallbackDept = String(currentUserDepartment || reqDept || 'Other').trim();
    const department = canOverrideDept && reqDept ? reqDept : fallbackDept;
    const rawItems = Array.isArray(req?.items) ? req.items : [];
    const items = rawItems
        .map(it => ({
            name: String(it?.name || '').trim(),
            itemCode: String(it?.itemCode || '').trim(),
            specification: String(it?.specification || '').trim(),
            quantity: Math.max(0.01, Number(it?.originalRequestedQuantity ?? it?.quantity ?? 1) || 1),
            unit: String(it?.unit || (isSvc ? 'Service' : 'Pcs')).trim() || (isSvc ? 'Service' : 'Pcs'),
            price: Number(it?.estimatedPrice ?? it?.price ?? 0) || 0,
            priceUnknown: isExt && Boolean(it?.priceUnknown)
        }))
        .filter(it => it.name);
    return {
        requestType: isSvc ? 'Service Order' : (isPO ? 'Purchase Order' : 'Requisition'),
        department,
        shouldOverrideDept: Boolean(canOverrideDept && reqDept && reqDept !== currentUserDepartment),
        priority: ['Normal', 'High', 'Urgent'].includes(req?.priority) ? req.priority : 'Normal',
        purpose: String(req?.purpose || '').trim(),
        notes: String(req?.notes || '').trim(),
        forDepartmentUse: isPO ? Boolean(req?.forDepartmentUse !== false) : true,
        taxIncluded: isExt ? (req?.taxIncluded !== false) : false,
        taxRate: isExt ? (Number(req?.taxRate || 0) > 0 ? Number(req.taxRate) : 15) : 0,
        discountAmount: isExt ? Math.max(0, Number(req?.discountAmount || 0)) : 0,
        serviceCategory: isSvc ? String(req?.serviceCategory || SERVICE_CATEGORIES[0]) : '',
        serviceType: isSvc ? String(req?.serviceType || SERVICE_TYPES[0]) : '',
        assetReference: isSvc ? String(req?.assetReference || '') : '',
        currentMileage: isSvc ? String(req?.nextMileage || req?.currentMileage || '') : '',
        items
    };
}

/**
 * Evaluates a request's financial impact against the department's monthly allocated budget.
 */
export function computeBudgetImpact({ req, budgets = [], requests = [], hotelSettings = {} } = {}) {
    if (!req || !req.department) {
        return { hasBudget: false };
    }
    const isPO = isPurchaseRequest(req);
    const isExt = isExternalOrder(req);
    if (isPO && hotelSettings && hotelSettings.budgetExcludeStoreRestock !== false && isStoreRestockPO(req)) {
        return { hasBudget: false, excludedAsStoreRestock: true };
    }
    if (!Array.isArray(budgets) || budgets.length === 0) {
        return { hasBudget: false };
    }
    if (hotelSettings && hotelSettings.budgetIncludeRequisitions === false && !isExt) {
        return { hasBudget: false };
    }
    const reqDate = req.createdAt?.toDate
        ? req.createdAt.toDate()
        : (req.createdAt instanceof Date ? req.createdAt : new Date());
    const period = `${reqDate.getFullYear()}-${String(reqDate.getMonth() + 1).padStart(2, '0')}`;

    const budgetDoc = budgets.find(b => b.department === req.department && b.month === period);
    if (!budgetDoc) {
        return { hasBudget: false, period };
    }

    const allocated = Number(budgetDoc.amount || 0);
    const alreadyCommitted = roundQty((requests || []).reduce((sum, r) => {
        if (!r || r.id === req.id) return sum;
        if (!isBudgetCountableRequest(r, hotelSettings) || r.department !== req.department) return sum;
        const d = r.createdAt?.toDate ? r.createdAt.toDate() : null;
        if (!d) return sum;
        const rPeriod = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        return rPeriod === period ? sum + getEffectiveRequestCost(r) : sum;
    }, 0), 2);

    const requestAmount = getEffectiveRequestCost(req);
    const projectedCommitted = roundQty(alreadyCommitted + requestAmount, 2);
    const remainingBefore = roundQty(allocated - alreadyCommitted, 2);
    const remainingAfter = roundQty(allocated - projectedCommitted, 2);
    const wouldExceed = allocated > 0 ? projectedCommitted > (allocated + 0.001) : requestAmount > 0;
    const exceededBy = wouldExceed ? roundQty(Math.max(0, projectedCommitted - allocated), 2) : 0;
    const usagePctAfter = allocated > 0 ? roundQty((projectedCommitted / allocated) * 100, 1) : 100;

    return {
        hasBudget: true,
        period,
        allocated,
        alreadyCommitted,
        requestAmount,
        projectedCommitted,
        remainingBefore,
        remainingAfter,
        wouldExceed,
        exceededBy,
        usagePctAfter
    };
}

/**
 * Computes percentage unit price change relative to previous base unit price.
 */
export function computePriceChangePct(prevPrice, newBasePrice) {
    const prev = Number(prevPrice);
    const next = Number(newBasePrice);
    if (!Number.isFinite(prev) || prev <= 0 || !Number.isFinite(next) || next <= 0) return null;
    return roundQty(((next - prev) / prev) * 100, 1);
}

/**
 * Saves a Blob download across standard browsers and the Capacitor Android APK WebView.
 * Uses window.AndroidFileBridge.saveFile(base64, filename, mimeType) when present in APK mode.
 */
export function saveBlobFile(blob, filename, mimeType = '') {
    const safeName = String(filename || 'download').replace(/[\\/:*?"<>|]/g, '_');
    const resolvedMime = mimeType || blob?.type || 'application/octet-stream';

    if (typeof window !== 'undefined' && window.AndroidFileBridge && typeof window.AndroidFileBridge.saveFile === 'function') {
        const reader = new FileReader();
        reader.onloadend = () => {
            const result = typeof reader.result === 'string' ? reader.result : '';
            const commaIdx = result.indexOf(',');
            const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : result;
            window.AndroidFileBridge.saveFile(base64, safeName, resolvedMime);
        };
        reader.readAsDataURL(blob);
        return 'android';
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return 'browser';
}

/**
 * Exports a jsPDF document cleanly in both browsers and Android APK WebView.
 */
export function saveJsPdfDocument(pdf, filename) {
    const safeName = String(filename || 'document.pdf').replace(/[\\/:*?"<>|]/g, '_');
    if (typeof window !== 'undefined' && window.AndroidFileBridge && typeof window.AndroidFileBridge.saveFile === 'function') {
        return saveBlobFile(pdf.output('blob'), safeName, 'application/pdf');
    }
    pdf.save(safeName);
    return 'browser';
}

function resolveRequestDateMs(req) {
    if (!req || !req.createdAt) return 0;
    if (typeof req.createdAt.toDate === 'function') return req.createdAt.toDate().getTime();
    if (req.createdAt instanceof Date) return req.createdAt.getTime();
    if (typeof req.createdAt === 'number') return req.createdAt;
    if (typeof req.createdAt === 'string') {
        const parsed = Date.parse(req.createdAt);
        return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
}

/**
 * Computes executive summary KPIs, monthly period rollups, department spend,
 * and pro-rata multi-vendor spend breakdowns across a list of requests.
 */
export function computeReportAnalytics(requests = []) {
    const list = Array.isArray(requests) ? requests : [];
    const committedSet = new Set(COMMITTED_STATUSES);
    const completedSet = new Set(['Received', 'Issued', 'Completed']);
    const pendingSet = new Set(['Pending', 'Qty Consent Pending', 'Amendment Pending']);

    let purchaseCount = 0;
    let storeCount = 0;
    let serviceCount = 0;
    let pendingCount = 0;
    let completedCount = 0;
    let rejectedOrCancelledCount = 0;
    let shortageCount = 0;
    let poCommittedSpend = 0;
    let storeCommittedSpend = 0;
    let serviceCommittedSpend = 0;
    let poEstimatedOnCommitted = 0;
    let totalItemLines = 0;

    const periodMap = new Map();
    const deptMap = new Map();
    const vendorMap = new Map();

    for (const req of list) {
        if (!req) continue;
        const isSvc = isServiceRequest(req);
        const isPO = isPurchaseRequest(req);
        const isExt = isPO || isSvc;
        const isCommitted = committedSet.has(req.status);
        const isCompleted = completedSet.has(req.status);
        const isTerminalRejected = req.status === 'Rejected' || req.status === 'Cancelled';
        const cost = Number(getEffectiveRequestCost(req) || 0);
        const estimated = req.estimatedTotalCost !== undefined && req.estimatedTotalCost !== null
            ? Number(req.estimatedTotalCost || 0)
            : cost;

        if (isSvc) serviceCount += 1;
        else if (isPO) purchaseCount += 1;
        else storeCount += 1;
        if (pendingSet.has(req.status)) pendingCount += 1;
        if (isCompleted) completedCount += 1;
        if (isTerminalRejected) rejectedOrCancelledCount += 1;
        if (req.shortagePending || req.shortageConsentDecision || req.shortageReason) shortageCount += 1;

        const items = Array.isArray(req.items) ? req.items : [];
        totalItemLines += items.length;

        if (isCommitted) {
            if (isSvc) {
                serviceCommittedSpend += cost;
                poEstimatedOnCommitted += estimated;
            } else if (isPO) {
                poCommittedSpend += cost;
                poEstimatedOnCommitted += estimated;
            } else {
                storeCommittedSpend += cost;
            }
        }

        // Period rollup
        const ms = resolveRequestDateMs(req);
        const d = ms ? new Date(ms) : null;
        const periodKey = d && !Number.isNaN(d.getTime())
            ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
            : 'Unknown';
        const periodLabel = d && !Number.isNaN(d.getTime())
            ? d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
            : 'Unknown Period';
        const pEntry = periodMap.get(periodKey) || {
            period: periodKey,
            label: periodLabel,
            count: 0,
            poCount: 0,
            storeCount: 0,
            serviceCount: 0,
            poCommitted: 0,
            storeCommitted: 0,
            serviceCommitted: 0,
            estimated: 0,
            variance: 0,
            completedCount: 0
        };
        pEntry.count += 1;
        if (isSvc) pEntry.serviceCount += 1;
        else if (isPO) pEntry.poCount += 1;
        else pEntry.storeCount += 1;
        if (isCompleted) pEntry.completedCount += 1;
        if (isCommitted) {
            if (isSvc) {
                pEntry.serviceCommitted += cost;
                pEntry.estimated += estimated;
                pEntry.variance += (cost - estimated);
            } else if (isPO) {
                pEntry.poCommitted += cost;
                pEntry.estimated += estimated;
                pEntry.variance += (cost - estimated);
            } else {
                pEntry.storeCommitted += cost;
            }
        }
        periodMap.set(periodKey, pEntry);

        // Department rollup
        const deptName = (req.department || 'Unassigned').trim() || 'Unassigned';
        const dEntry = deptMap.get(deptName) || {
            department: deptName,
            count: 0,
            poCount: 0,
            storeCount: 0,
            serviceCount: 0,
            poSpend: 0,
            storeSpend: 0,
            serviceSpend: 0,
            committedTotal: 0
        };
        dEntry.count += 1;
        if (isSvc) dEntry.serviceCount += 1;
        else if (isPO) dEntry.poCount += 1;
        else dEntry.storeCount += 1;
        if (isCommitted) {
            if (isSvc) dEntry.serviceSpend += cost;
            else if (isPO) dEntry.poSpend += cost;
            else dEntry.storeSpend += cost;
            dEntry.committedTotal += cost;
        }
        deptMap.set(deptName, dEntry);

        // Vendor rollup (Purchase & Service Orders in committed statuses, pro-rating tax/discount across active items)
        if (isExt && isCommitted) {
            const activeItems = items.filter(it => !it?.rejectedByApprover);
            const rawItemSum = activeItems.reduce((sum, it) => {
                const qty = Number(it.quantity || 0);
                const unitPrice = Number(it.actualPrice ?? it.price ?? it.unitPrice ?? it.estimatedPrice ?? 0);
                return sum + (qty * unitPrice);
            }, 0);

            if (activeItems.length === 0) {
                const vName = (req.supplier || 'Unassigned Vendor').trim() || 'Unassigned Vendor';
                const vEntry = vendorMap.get(vName) || { vendor: vName, poIds: new Set(), itemCount: 0, committedSpend: 0 };
                if (req.id) vEntry.poIds.add(req.id);
                vEntry.committedSpend += cost;
                vendorMap.set(vName, vEntry);
            } else {
                const scaleFactor = rawItemSum > 0 ? (cost / rawItemSum) : 0;
                activeItems.forEach((it, idx) => {
                    const vName = (it.supplier || it.vendor || req.supplier || 'Unassigned Vendor').trim() || 'Unassigned Vendor';
                    const vEntry = vendorMap.get(vName) || { vendor: vName, poIds: new Set(), itemCount: 0, committedSpend: 0 };
                    vEntry.poIds.add(req.id || `req-${periodKey}-${dEntry.count}-${idx}`);
                    vEntry.itemCount += 1;
                    const lineRaw = Number(it.quantity || 0) * Number(it.actualPrice ?? it.price ?? it.unitPrice ?? it.estimatedPrice ?? 0);
                    const lineAllocated = rawItemSum > 0
                        ? lineRaw * scaleFactor
                        : (cost / activeItems.length);
                    vEntry.committedSpend += lineAllocated;
                    vendorMap.set(vName, vEntry);
                });
            }
        }
    }

    const externalCommittedTotal = roundQty(poCommittedSpend + serviceCommittedSpend, 2);
    const totalCommittedSpend = roundQty(externalCommittedTotal + storeCommittedSpend, 2);
    const varianceAmount = roundQty(externalCommittedTotal - poEstimatedOnCommitted, 2);
    const variancePct = poEstimatedOnCommitted > 0
        ? roundQty((varianceAmount / poEstimatedOnCommitted) * 100, 1)
        : 0;
    const actionableCount = Math.max(0, list.length - rejectedOrCancelledCount);
    const completionRatePct = actionableCount > 0
        ? roundQty((completedCount / actionableCount) * 100, 1)
        : 0;

    const periods = Array.from(periodMap.values())
        .map(p => ({
            ...p,
            poCommitted: roundQty(p.poCommitted, 2),
            storeCommitted: roundQty(p.storeCommitted, 2),
            serviceCommitted: roundQty(p.serviceCommitted, 2),
            estimated: roundQty(p.estimated, 2),
            variance: roundQty(p.variance, 2),
            totalCommitted: roundQty(p.poCommitted + p.storeCommitted + p.serviceCommitted, 2)
        }))
        .sort((a, b) => b.period.localeCompare(a.period));

    const departments = Array.from(deptMap.values())
        .map(d => ({
            ...d,
            poSpend: roundQty(d.poSpend, 2),
            storeSpend: roundQty(d.storeSpend, 2),
            serviceSpend: roundQty(d.serviceSpend, 2),
            committedTotal: roundQty(d.committedTotal, 2),
            sharePct: totalCommittedSpend > 0 ? roundQty((d.committedTotal / totalCommittedSpend) * 100, 1) : 0
        }))
        .sort((a, b) => b.committedTotal - a.committedTotal || b.count - a.count);

    const vendors = Array.from(vendorMap.values())
        .map(v => ({
            vendor: v.vendor,
            poCount: v.poIds.size,
            itemCount: v.itemCount,
            committedSpend: roundQty(v.committedSpend, 2),
            sharePct: externalCommittedTotal > 0 ? roundQty((v.committedSpend / externalCommittedTotal) * 100, 1) : 0
        }))
        .sort((a, b) => b.committedSpend - a.committedSpend || b.poCount - a.poCount);

    return {
        totalCount: list.length,
        purchaseCount,
        storeCount,
        serviceCount,
        pendingCount,
        completedCount,
        rejectedOrCancelledCount,
        shortageCount,
        totalItemLines,
        poCommittedSpend: roundQty(poCommittedSpend, 2),
        storeCommittedSpend: roundQty(storeCommittedSpend, 2),
        serviceCommittedSpend: roundQty(serviceCommittedSpend, 2),
        totalCommittedSpend,
        poEstimatedOnCommitted: roundQty(poEstimatedOnCommitted, 2),
        varianceAmount,
        variancePct,
        completionRatePct,
        periods,
        departments,
        vendors
    };
}

/** Sanitizes user-supplied strings against spreadsheet formula injection without corrupting numbers. */
export function safeExcelText(val) {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/^[=+\-@\t\r]/.test(str) && !/^-\d+(\.\d+)?$/.test(str)) {
        return `'${str}`;
    }
    return str;
}

/**
 * Classifies & organizes filtered requests into a structured, Excel-ready multi-sheet dataset
 * (Executive Summary, By Department, By Vendor, Purchase Orders, Store Requisitions, Service Orders,
 * AP & Unpaid Credits, and All Line Items) with numeric fields for native Excel formulas & pivot tables.
 */
export function buildExcelReportDataset(requests = [], { users = [], refDate = new Date(), showEcDates = false } = {}) {
    const list = Array.isArray(requests) ? requests : [];
    const userEmailById = new Map();
    (Array.isArray(users) ? users : []).forEach(u => {
        if (u && u.id && u.email) userEmailById.set(u.id, u.email);
    });

    const analytics = computeReportAnalytics(list);
    const ap = computeApPaymentAnalytics(list, refDate);
    const statusMap = new Map();
    const priorityMap = new Map();
    const vendorPayMap = new Map();

    const poRows = [];
    const reqRows = [];
    const svcRows = [];
    const apRows = [];
    const lineItemRows = [];

    const fmtDate = (ts) => {
        if (!ts) return '';
        const d = typeof ts.toDate === 'function' ? ts.toDate() : (typeof ts.seconds === 'number' ? new Date(ts.seconds * 1000) : new Date(ts));
        return Number.isNaN(d.getTime()) ? '' : getLocalDateIsoString(d);
    };

    for (const req of list) {
        const isSvc = isServiceRequest(req);
        const isPO = isPurchaseRequest(req);
        const isExt = isPO || isSvc;
        const ref = getDisplayRequestRef(req);
        const isoDate = fmtDate(req.createdAt);
        const ecDate = (showEcDates && isoDate) ? formatEthiopianDate(isoDate) : '';
        const requestedBy = userEmailById.get(req.createdBy) || req.createdByEmail || '';
        const approvedBy = req.processedByEmail ? `${req.processedByEmail}${req.processedByRole ? ` (${req.processedByRole})` : ''}` : '';
        const orderedBy = req.orderedByEmail || '';
        const vendorsList = isExt ? extractRequestVendors(req).map(v => (typeof v === 'string' ? v : v.name)).filter(Boolean) : [];
        const vendorsStr = isExt ? (vendorsList.join(', ') || 'Unassigned') : 'Central Store';
        const effective = roundQty(getEffectiveRequestCost(req), 2);
        const estimated = req.estimatedTotalCost !== undefined && req.estimatedTotalCost !== null
            ? roundQty(Number(req.estimatedTotalCost), 2)
            : effective;
        const variance = roundQty(effective - estimated, 2);
        const pay = isExt && isApTrackablePO(req) ? computePaymentSummary(req, refDate) : null;
        const isCredit = isExt && (Boolean(req.isCreditPurchase) || isCreditPaymentTerm(req.paymentTerms));
        const termsLabel = isExt ? normalizePaymentTerm(req.paymentTerms) : '';
        const shortageNote = req.shortagePending
            ? `Pending Dept Consent: ${req.shortageReason || ''}`
            : (req.shortageConsentDecision ? `${req.shortageConsentDecision}: ${req.shortageReason || ''}` : '');
        const combinedNotes = [req.notes, req.approvalNotes ? `Approval: ${req.approvalNotes}` : '', shortageNote].filter(Boolean).join(' | ');
        const items = Array.isArray(req.items) ? req.items : [];

        // Status & Priority summaries
        const stKey = req.status || 'Unknown';
        const stEntry = statusMap.get(stKey) || { status: stKey, count: 0, totalValue: 0 };
        stEntry.count += 1;
        stEntry.totalValue = roundQty(stEntry.totalValue + effective, 2);
        statusMap.set(stKey, stEntry);

        const prKey = req.priority || 'Normal';
        const prEntry = priorityMap.get(prKey) || { priority: prKey, count: 0, totalValue: 0 };
        prEntry.count += 1;
        prEntry.totalValue = roundQty(prEntry.totalValue + effective, 2);
        priorityMap.set(prKey, prEntry);

        // Vendor payment rollup (attributed cleanly to primary vendor)
        if (pay && isExt) {
            const pvKey = vendorsList[0] || req.supplier || 'Unassigned Vendor';
            const vp = vendorPayMap.get(pvKey) || { paid: 0, balanceDue: 0, overdue: 0 };
            vp.paid = roundQty(vp.paid + pay.paidAmount, 2);
            vp.balanceDue = roundQty(vp.balanceDue + pay.balanceDue, 2);
            if (pay.isOverdue) vp.overdue = roundQty(vp.overdue + pay.balanceDue, 2);
            vendorPayMap.set(pvKey, vp);
        }

        if (isPO) {
            poRows.push({
                ref,
                date: isoDate,
                ecDate,
                department: req.department || '',
                status: req.status || '',
                vendors: vendorsStr,
                paymentTerms: termsLabel,
                isCredit: isCredit ? 'Yes' : 'No',
                requestedBy,
                approvedBy,
                orderedBy,
                invoiceRef: req.invoiceNumber || req.deliveryNote || req.orderRef || '',
                estimated,
                subtotal: roundQty(Number(req.subtotalCost || 0), 2),
                tax: roundQty(Number(req.taxAmount || 0), 2),
                discount: roundQty(Number(req.discountAmount || 0), 2),
                actualTotal: effective,
                variance,
                whtRate: pay ? roundQty(pay.whtRate || 0, 2) : 0,
                whtAmount: pay ? roundQty(pay.whtAmount || 0, 2) : 0,
                rtvCredit: pay ? roundQty(pay.creditNoteTotal || 0, 2) : 0,
                netPayable: pay ? pay.netPayable : 0,
                paid: pay ? pay.paidAmount : 0,
                balanceDue: pay ? pay.balanceDue : 0,
                paymentStatus: pay ? pay.paymentStatus : 'N/A (Not Ordered)',
                dueDate: pay ? (pay.dueDate || '') : '',
                priority: req.priority || 'Normal',
                archived: req.archived === true ? 'Yes' : 'No',
                notes: combinedNotes
            });
        } else if (isSvc) {
            svcRows.push({
                ref,
                date: isoDate,
                category: req.serviceCategory || 'Service',
                serviceType: req.serviceType || '',
                assetReference: req.assetReference || '',
                department: req.department || '',
                status: req.status || '',
                vendor: vendorsStr,
                paymentTerms: termsLabel,
                isCredit: isCredit ? 'Yes' : 'No',
                estimated,
                actualTotal: effective,
                variance,
                whtAmount: pay ? roundQty(pay.whtAmount || 0, 2) : 0,
                netPayable: pay ? pay.netPayable : 0,
                paid: pay ? pay.paidAmount : 0,
                balanceDue: pay ? pay.balanceDue : 0,
                paymentStatus: pay ? pay.paymentStatus : 'N/A (Not Ordered)',
                dueDate: pay ? (pay.dueDate || '') : '',
                nextServiceDue: req.nextServiceDue || '',
                mileage: req.nextMileage || req.currentMileage || '',
                notes: combinedNotes
            });
        } else {
            const returned = roundQty(Number(req.returnedToStoreTotal || 0), 2);
            reqRows.push({
                ref,
                date: isoDate,
                department: req.department || '',
                status: req.status || '',
                requestedBy,
                approvedBy,
                itemCount: items.length,
                issuedValue: effective,
                returnedRsn: returned,
                netDeptCharge: roundQty(Math.max(0, effective - returned), 2),
                priority: req.priority || 'Normal',
                archived: req.archived === true ? 'Yes' : 'No',
                notes: combinedNotes
            });
        }

        if (pay && isExt) {
            apRows.push({
                ref,
                flow: isSvc ? 'Service (WO)' : 'Purchase (PO)',
                date: isoDate,
                department: req.department || '',
                vendor: vendorsStr,
                orderStatus: req.status || '',
                paymentTerms: termsLabel,
                creditType: isCredit ? 'Credit' : 'Non-Credit',
                dueDate: pay.dueDate || '',
                isOverdue: pay.isOverdue,
                netPayable: pay.netPayable,
                whtAmount: pay.whtAmount || 0,
                rtvCredit: pay.creditNoteTotal || 0,
                paid: pay.paidAmount,
                balanceDue: pay.balanceDue,
                paymentStatus: pay.isOverdue ? 'OVERDUE' : pay.paymentStatus,
                lastPaymentRef: req.lastPaymentRef || '',
                lastPaymentDate: req.lastPaymentDate || ''
            });
        }

        // Individual line items (1 row per SKU/service line — ready for Excel Pivot Tables!)
        items.forEach(it => {
            if (!it) return;
            const qty = roundQty(Number(it.quantity || 0), 3);
            const origQty = it.originalRequestedQuantity !== undefined && it.originalRequestedQuantity !== null
                ? roundQty(Number(it.originalRequestedQuantity), 3)
                : qty;
            const unitPrice = roundQty(Number(it.actualPrice ?? it.price ?? it.unitPrice ?? it.estimatedPrice ?? 0), 2);
            const lineTotal = (it.rejectedByApprover || it.notPurchased) ? 0 : roundQty(qty * unitPrice, 2);
            let itemState = 'OK';
            if (it.rejectedByApprover) itemState = 'REJECTED';
            else if (it.notPurchased) itemState = 'NOT BOUGHT';
            else if (it.overPurchased) itemState = 'OVER-PURCHASED';
            else if (it.unitChanged) itemState = 'UNIT CHANGED';

            lineItemRows.push({
                ref,
                date: isoDate,
                flow: isSvc ? 'Service (WO)' : (isPO ? 'Purchase (PO)' : 'Store Req'),
                department: req.department || '',
                status: req.status || '',
                vendor: isExt ? (it.supplier || it.vendor || req.supplier || 'Unassigned') : 'Central Store',
                itemName: it.name || 'Item',
                specification: it.specification || '',
                unit: formatUnitLabel(it.unit || 'Each'),
                origQty,
                finalQty: qty,
                receivedQty: roundQty(Number(it.receivedQuantity || 0), 3),
                issuedQty: roundQty(Number(it.issuedQuantity || 0), 3),
                returnedQty: roundQty(Number(it.returnedQuantity || 0), 3),
                unitPrice,
                lineTotal,
                itemState
            });
        });
    }

    // Sort AP sheet: OVERDUE first -> Unpaid Credit -> Partially Paid -> Unpaid Non-Credit -> Paid
    const apRank = (row) => {
        if (row.isOverdue) return 0;
        if (row.paymentStatus !== 'Paid' && row.creditType === 'Credit') return 1;
        if (row.paymentStatus === 'Partially Paid') return 2;
        if (row.paymentStatus !== 'Paid') return 3;
        return 4;
    };
    apRows.sort((a, b) => apRank(a) - apRank(b) || (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || b.balanceDue - a.balanceDue);

    const statusBreakdown = Array.from(statusMap.values())
        .map(s => ({ ...s, sharePct: list.length > 0 ? roundQty((s.count / list.length) * 100, 1) : 0 }))
        .sort((a, b) => b.count - a.count);

    const priorityBreakdown = Array.from(priorityMap.values())
        .sort((a, b) => b.count - a.count);

    const vendorRows = analytics.vendors.map(v => {
        const vp = vendorPayMap.get(v.vendor) || { paid: 0, balanceDue: 0, overdue: 0 };
        const sc = computeVendorScorecard(list, v.vendor, { vendorName: v.vendor, refDate });
        return {
            vendor: v.vendor,
            poCount: v.poCount,
            itemCount: v.itemCount,
            committedSpend: v.committedSpend,
            sharePct: v.sharePct,
            paid: vp.paid,
            balanceDue: vp.balanceDue,
            overdue: vp.overdue,
            score: sc.score,
            onTimePct: sc.onTimePct,
            rejectionPct: sc.rejectionPct,
            avgLeadDays: sc.avgLeadDays
        };
    });

    return {
        analytics,
        ap,
        statusBreakdown,
        priorityBreakdown,
        deptRows: analytics.departments,
        vendorRows,
        poRows,
        reqRows,
        svcRows,
        apRows,
        lineItemRows
    };
}

