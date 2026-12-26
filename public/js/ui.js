/**
 * UI module — rendering, modals, notifications, theme, and navigation.
 * All display logic lives here. No data mutations.
 */

import state from './state.js?v=3.24.2';
import { doc, getDoc } from './firebase.js?v=3.24.2';
import {
    DEPARTMENTS, ROLES, AVAILABLE_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, PERMISSION_CATEGORIES, PERMISSION_LEVELS, LEGACY_PERMISSION_FALLBACK, INVENTORY_ACCESS_PERMISSIONS,
    UNITS, formatUnitLabel, PAYMENT_TERMS, DEFAULT_PAYMENT_TERM, normalizePaymentTerm, INVENTORY_CATEGORIES, DEFAULT_UNIT_MULTIPLIERS, DEFAULT_HOTEL_SETTINGS, COMMITTED_STATUSES,
    SERVICE_CATEGORIES, SERVICE_TYPES, SERVICE_BILLING_CYCLES, buildServiceRequestDraftFromCatalog, computeUpcomingServiceRenewals,
    DEFAULT_STORE_LOCATIONS, WASTE_REASONS, computeExpiringBatches, computeWasteSummary,
    t, formatEthiopianDate, needsMdSecondStageApproval, computeVendorScorecard,
    SPARK_QUERY_LIMITS,
    getUnitConversionFactor, isPurchaseRequest, isServiceRequest, isExternalOrder, isStoreRestockPO, normalizeRole,
    isProtectedSystemRole, buildShortRoleLabel, resolveActiveRoles,
    escapeHtml, safeCsvCell, formatMoney, roundQty,
    computeRequestTotals, computeBudgetImpact, computePriceChangePct,
    computeMonthlyBudgetSpendMap, buildDuplicateRequestDraft,
    getEffectiveRequestCost, isBudgetCountableRequest, evaluatePriceAmendment,
    extractRequestVendors, isDepartmentDirectPurchase, saveBlobFile,
    computeReportAnalytics, ALL_REQUEST_STATUSES,
    doesInventoryMatchDepartment, isNotificationVisibleToUser,
    getLockedStoreUnit, filterRequestsByMonth, filterRequestsByDateRange, resolveRequestItemUnitPrice,
    getLocalDateIsoString, isRequiredByDateValid,
    PAYMENT_STATUSES, computePaymentDueDateIso, computePaymentSummary, computeWhtAmount, evaluateRfqCompliance, computeAssetLifetimeStats, validateSafeAttachmentUrl,
    isApTrackablePO, isCreditPaymentTerm, isUnpaidCreditPO, findUnpaidCreditPOs, findUnpaidPayablePOs, matchesPaymentStatusFilter, computeApPaymentAnalytics,
    getDisplayRequestRef, isSafeLogoDataUrl, formatItemCode, isRequestArchivable, computeReplenishmentSuggestions,
    buildMailtoHref, evaluatePoOrderLineVariance, resolveFactorToBaseUnit, resolvePoLineSelection,
    getEffectiveApprovedBaselineFactor
} from './config.js?v=3.24.2';

function buildCreditBadgeHtml(req, paySummary = null, { compact = false } = {}) {
    if (!req || !isExternalOrder(req)) return '';
    const isCredit = Boolean(req.isCreditPurchase) || isCreditPaymentTerm(req.paymentTerms);
    if (!isCredit) return '';
    const summary = paySummary || (isApTrackablePO(req) ? computePaymentSummary(req) : null);
    const termsLabel = normalizePaymentTerm(req.paymentTerms);
    let label = 'CREDIT';
    let cls = 'bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200 border-amber-300 dark:border-amber-700';
    let icon = 'fa-credit-card';
    if (summary) {
        if (summary.paymentStatus === 'Paid') {
            label = compact ? 'CREDIT PAID' : 'CREDIT • PAID';
            cls = 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700';
            icon = 'fa-check-circle';
        } else if (summary.isOverdue) {
            label = compact ? 'CREDIT LATE' : 'CREDIT • OVERDUE';
            cls = 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200 border-rose-400 dark:border-rose-700';
            icon = 'fa-exclamation-triangle';
        } else if (summary.paymentStatus === 'Partially Paid') {
            label = compact ? 'CREDIT PART' : 'CREDIT • PARTIAL';
            cls = 'bg-orange-100 text-orange-900 dark:bg-orange-900/50 dark:text-orange-200 border-orange-300 dark:border-orange-700';
        } else {
            label = compact ? 'CREDIT DUE' : 'CREDIT • UNPAID';
            cls = 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 border-amber-400 dark:border-amber-600';
        }
    }
    const sizeCls = compact ? 'px-1.5 py-0.5 text-[9px]' : 'px-2 py-0.5 text-[10px]';
    const titleParts = [`Credit Purchase: ${termsLabel}`];
    if (summary) {
        titleParts.push(`Balance: ${money(summary.balanceDue)}`);
        if (summary.dueDate) titleParts.push(`Due: ${summary.dueDate}`);
    }
    return `<span class="inline-flex items-center gap-1 rounded-full border font-bold whitespace-nowrap ${sizeCls} ${cls}" title="${escapeHtml(titleParts.join(' | '))}"><i class="fas ${icon} text-[9px]" aria-hidden="true"></i>${escapeHtml(label)}</span>`;
}

/**
 * Renders the hotel-wide open unpaid credits alert banner on Dashboard and Orders.
 * Uses only in-memory caches (populated by the bounded live unpaid-credits listener).
 */
export function renderUnpaidCreditsBanner(requests = state.allRequestsCache || []) {
    const dashEl = document.getElementById('unpaid-credits-banner');
    const ordersEl = document.getElementById('my-requests-credits-banner');
    if (!dashEl && !ordersEl) return;

    const canSeeCredits = canUserViewAllRequests(state.userRole) ||
        hasPermission(state.userRole, 'manage_payments') ||
        hasPermission(state.userRole, 'place_purchase_orders');

    if (!canSeeCredits) {
        if (dashEl) { dashEl.classList.add('hidden'); dashEl.innerHTML = ''; }
        if (ordersEl) { ordersEl.classList.add('hidden'); ordersEl.innerHTML = ''; }
        return;
    }

    const info = findUnpaidPayablePOs(requests);
    if (info.allUnpaid.length === 0) {
        if (dashEl) { dashEl.classList.add('hidden'); dashEl.innerHTML = ''; }
        if (ordersEl) { ordersEl.classList.add('hidden'); ordersEl.innerHTML = ''; }
        return;
    }

    const hasCredit = info.creditUnpaid.length > 0;
    const hasNonCredit = info.nonCreditUnpaid.length > 0;
    const hasOverdue = info.overdueCount > 0;
    const wrapCls = hasOverdue
        ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-300 dark:border-rose-700 text-rose-950 dark:text-rose-100'
        : 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100';
    const iconCls = hasOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400';

    const renderChip = (row) => {
        const chipCls = row.isOverdue
            ? 'bg-white/90 dark:bg-gray-800 border-rose-300 dark:border-rose-700 hover:bg-rose-100 dark:hover:bg-rose-900/40'
            : (row.isCredit
                ? 'bg-white/90 dark:bg-gray-800 border-amber-300 dark:border-amber-700 hover:bg-amber-100 dark:hover:bg-amber-900/40'
                : 'bg-white/90 dark:bg-gray-800 border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-700/60');
        return `<button type="button" class="view-request-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold transition-colors shadow-sm ${chipCls}" data-id="${escapeHtml(row.id)}" title="${escapeHtml(`${row.paymentTerms} — Open details and record payment`)}">
            <span class="font-mono">${escapeHtml(row.ref)}</span>
            <span class="text-gray-600 dark:text-gray-300 truncate max-w-[130px]">${escapeHtml(row.supplier)}</span>
            ${!row.isCredit ? `<span class="px-1 py-0.5 rounded bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[9px] font-bold">${escapeHtml(row.paymentTerms)}</span>` : ''}
            <strong class="${row.isOverdue ? 'text-rose-700 dark:text-rose-300' : 'text-amber-800 dark:text-amber-200'}">${money(row.balanceDue)}</strong>
            ${row.dueDate ? `<span class="text-[10px] ${row.isOverdue ? 'text-rose-600 font-bold' : 'text-gray-500 dark:text-gray-400'}">${row.isOverdue ? 'LATE ' : 'Due '}${escapeHtml(row.dueDate)}</span>` : ''}
        </button>`;
    };

    const primaryList = hasCredit ? info.creditUnpaid : info.nonCreditUnpaid;
    const primaryBalance = hasCredit ? info.creditUnpaidBalance : info.nonCreditUnpaidBalance;
    const primaryOverdueCount = hasCredit ? info.creditOverdueCount : info.nonCreditOverdueCount;
    const primaryOverdueBalance = hasCredit ? info.creditOverdueBalance : info.nonCreditOverdueBalance;
    const countLabel = hasCredit
        ? `${info.creditUnpaid.length} Unpaid Credit Purchase${info.creditUnpaid.length === 1 ? '' : 's'}`
        : `${info.nonCreditUnpaid.length} Unpaid PO / Service Order${info.nonCreditUnpaid.length === 1 ? '' : 's'} (Non-Credit)`;
    const overdueChip = primaryOverdueCount > 0
        ? `<span class="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">${primaryOverdueCount} OVERDUE (${money(primaryOverdueBalance)})</span>`
        : '';

    const topChips = primaryList.slice(0, 4).map(renderChip).join('');
    const extraChips = primaryList.slice(4).map(renderChip).join('');
    const moreBlock = primaryList.length > 4
        ? `<details class="mt-2">
               <summary class="text-[11px] font-semibold cursor-pointer underline">Show all ${primaryList.length} unpaid ${hasCredit ? 'credit POs' : 'orders'}</summary>
               <div class="flex flex-wrap gap-1.5 mt-2">${extraChips}</div>
           </details>`
        : '';

    const secondaryNonCreditBlock = (hasCredit && hasNonCredit)
        ? `<details class="mt-2.5 pt-2 border-t border-amber-300/60 dark:border-amber-700/60">
               <summary class="text-[11px] font-semibold cursor-pointer">Other Unpaid POs / Services (Cash on Delivery / Advance / Petty Cash): ${info.nonCreditUnpaid.length} — ${money(info.nonCreditUnpaidBalance)}${info.nonCreditOverdueCount > 0 ? ` <span class="text-rose-600 dark:text-rose-400 font-bold">(${info.nonCreditOverdueCount} Overdue)</span>` : ''}</summary>
               <div class="flex flex-wrap gap-1.5 mt-2">${info.nonCreditUnpaid.map(renderChip).join('')}</div>
           </details>`
        : '';

    const subText = hasCredit
        ? 'Click any PO below to view details or record payment'
        : 'Includes Cash on Delivery / Advance / Petty Cash orders with no recorded payment';

    const html = `
        <div class="rounded-xl border-2 p-3.5 sm:p-4 shadow-sm ${wrapCls}">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-bold">
                    <i class="fas ${hasCredit ? 'fa-credit-card' : 'fa-wallet'} ${iconCls}" aria-hidden="true"></i>
                    <span>${escapeHtml(countLabel)} — Total Balance: ${money(primaryBalance)}</span>
                    ${overdueChip}
                </div>
                <span class="text-[11px] opacity-80">${escapeHtml(subText)}</span>
            </div>
            <div class="flex flex-wrap gap-1.5 mt-2.5">${topChips}</div>
            ${moreBlock}
            ${secondaryNonCreditBlock}
        </div>
    `;
    if (dashEl) { dashEl.innerHTML = html; dashEl.classList.remove('hidden'); }
    if (ordersEl) { ordersEl.innerHTML = html; ordersEl.classList.remove('hidden'); }
}

/**
 * Renders upcoming & overdue Service / Maintenance renewals (DSTV, Lift AMC, Car, TV, Printer).
 * Runs purely in memory over cached requests (zero extra Firestore reads).
 */
export function renderServiceRenewalsBanner(requests = state.allRequestsCache || []) {
    const dashEl = document.getElementById('service-renewals-banner');
    const ordersEl = document.getElementById('my-requests-renewals-banner');
    if (!dashEl && !ordersEl) return;

    const renewals = computeUpcomingServiceRenewals(requests, { withinDays: 30 });
    const visible = canUserViewAllRequests(state.userRole)
        ? renewals
        : renewals.filter(r => !r.department || r.department === state.userDepartment);
    if (visible.length === 0) {
        if (dashEl) { dashEl.classList.add('hidden'); dashEl.innerHTML = ''; }
        if (ordersEl) { ordersEl.classList.add('hidden'); ordersEl.innerHTML = ''; }
        return;
    }

    const overdueCount = visible.filter(r => r.isOverdue).length;
    const wrapCls = overdueCount > 0
        ? 'bg-indigo-50 dark:bg-indigo-950/35 border-indigo-400 dark:border-indigo-700 text-indigo-950 dark:text-indigo-100'
        : 'bg-sky-50 dark:bg-sky-950/30 border-sky-300 dark:border-sky-700 text-sky-950 dark:text-sky-100';

    const chips = visible.slice(0, 5).map(r => {
        const dueBadge = r.isOverdue
            ? `<span class="text-rose-600 dark:text-rose-400 font-bold">OVERDUE ${Math.abs(r.daysUntilDue)}d</span>`
            : `<span class="text-amber-700 dark:text-amber-300 font-semibold">${r.daysUntilDue === 0 ? 'DUE TODAY' : `In ${r.daysUntilDue}d`}</span>`;
        return `<div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white/90 dark:bg-gray-800 text-[11px] shadow-sm">
            <button type="button" class="view-request-btn font-semibold hover:underline flex items-center gap-1" data-id="${escapeHtml(r.id)}" title="Open service order">
                <i class="fas fa-tools text-indigo-500"></i>
                <span class="truncate max-w-[140px]">${escapeHtml(r.assetReference)}</span>
                <span class="text-gray-400">(${escapeHtml(r.serviceCategory.split('/')[0].trim())})</span>
            </button>
            ${dueBadge}
            ${hasPermission(state.userRole, 'create_request') ? `<button type="button" class="renew-service-btn ml-1 px-1.5 py-0.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-[10px] font-bold" data-id="${escapeHtml(r.id)}" title="Create next renewal / service work order">Renew</button>` : ''}
        </div>`;
    }).join('');

    const html = `
        <div class="rounded-xl border-2 p-3.5 sm:p-4 shadow-sm ${wrapCls}">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-bold">
                <span class="flex items-center gap-2"><i class="fas fa-calendar-check text-indigo-600 dark:text-indigo-400"></i>Upcoming Service &amp; Subscription Renewals (${visible.length})${overdueCount > 0 ? ` <span class="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px]">${overdueCount} OVERDUE</span>` : ''}</span>
                <span class="text-[11px] font-normal opacity-80">Next 30 days (DSTV, Lift, Car, Printer, TV)</span>
            </div>
            <div class="flex flex-wrap gap-1.5 mt-2.5">${chips}</div>
        </div>
    `;
    if (dashEl) { dashEl.innerHTML = html; dashEl.classList.remove('hidden'); }
    if (ordersEl) { ordersEl.innerHTML = html; ordersEl.classList.remove('hidden'); }
}

function buildApBadgeHtml(paySummary, { compact = false } = {}) {
    if (!paySummary) return '';
    const cls = paySummary.paymentStatus === 'Paid'
        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 border-emerald-300 dark:border-emerald-700'
        : (paySummary.paymentStatus === 'Partially Paid'
            ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 border-amber-300 dark:border-amber-700'
            : (paySummary.isOverdue
                ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200 border-rose-300 dark:border-rose-700'
                : 'bg-slate-100 text-slate-800 dark:bg-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'));
    const overdueTag = paySummary.isOverdue ? (compact ? ' • LATE' : ' • OVERDUE') : '';
    const sizeCls = compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[10px]';
    const titleText = `AP: ${paySummary.paymentStatus}${paySummary.isOverdue ? ' (Overdue)' : ''} | Net: ${money(paySummary.netPayable)} | Paid: ${money(paySummary.paidAmount)} | Balance: ${money(paySummary.balanceDue)}${paySummary.dueDate ? ` | Due: ${paySummary.dueDate}` : ''}`;
    const icon = paySummary.paymentStatus === 'Paid'
        ? 'fa-check-circle'
        : (paySummary.isOverdue ? 'fa-exclamation-circle' : 'fa-wallet');
    return `<span class="inline-flex items-center gap-1 rounded-full border font-bold whitespace-nowrap ${sizeCls} ${cls}" title="${escapeHtml(titleText)}"><i class="fas ${icon} text-[9px]" aria-hidden="true"></i>${escapeHtml(paySummary.paymentStatus)}${overdueTag}</span>`;
}

function buildUnitOptionsHtml(selectedUnit = 'Pcs') {
    const cleanSelected = String(selectedUnit || 'Pcs').trim();
    const isStandard = UNITS.includes(cleanSelected);
    const options = UNITS.map(u =>
        `<option value="${escapeHtml(u)}" ${cleanSelected === u ? 'selected' : ''}>${escapeHtml(formatUnitLabel(u))}</option>`
    );
    if (cleanSelected && cleanSelected !== '__other__' && !isStandard) {
        options.push(`<option value="${escapeHtml(cleanSelected)}" selected>${escapeHtml(cleanSelected)}</option>`);
    }
    options.push('<option value="__other__">+ Other (Custom Unit)...</option>');
    return options.join('');
}

function isPendingDepartmentHandoverPO(r) {
    if (!r || !isPurchaseRequest(r) || !isDepartmentDirectPurchase(r)) return false;
    if (r.status !== 'Partially Received' && r.status !== 'Received' && r.status !== 'Partially Issued') return false;
    return (r.items || []).some(it => Number(it.receivedQuantity || 0) > (Number(it.issuedQuantity || 0) + 0.0001));
}

export function getHotelSettings() {
    return {
        ...DEFAULT_HOTEL_SETTINGS,
        ...(state.hotelSettings || {})
    };
}

export function applyHotelBranding() {
    const cfg = getHotelSettings();
    const titleEl = document.getElementById('sidebar-hotel-title');
    if (titleEl) titleEl.textContent = cfg.hotelName;
    document.title = cfg.hotelName;

    const nameInput = document.getElementById('setting-hotel-name');
    const subtitleInput = document.getElementById('setting-hotel-subtitle');
    const currInput = document.getElementById('setting-currency');
    const addrInput = document.getElementById('setting-hotel-address');
    const storeInput = document.getElementById('setting-receiving-store');
    const storeLocsInput = document.getElementById('setting-store-locations');
    const themeInput = document.getElementById('setting-voucher-theme');
    const footInput = document.getElementById('setting-footer-note');
    const logoDataInput = document.getElementById('setting-hotel-logo-data');
    const logoPreview = document.getElementById('setting-hotel-logo-preview');
    const clearLogoBtn = document.getElementById('clear-hotel-logo-btn');
    const taxLabelInput = document.getElementById('setting-tax-label');
    const defaultTaxInput = document.getElementById('setting-default-tax');
    const defaultWhtInput = document.getElementById('setting-default-wht');
    const rfqThresholdInput = document.getElementById('setting-rfq-threshold');
    const tier1Input = document.getElementById('setting-approval-tier1');
    const ecDatesInput = document.getElementById('setting-show-ec-dates');
    const priceToleranceInput = document.getElementById('setting-price-tolerance');
    const budgetReqsInput = document.getElementById('setting-budget-reqs');
    const budgetExcludeRestockInput = document.getElementById('setting-budget-exclude-restock');
    const budgetCarryoverInput = document.getElementById('setting-budget-carryover');
    if (nameInput && !nameInput.matches(':focus')) nameInput.value = cfg.hotelName;
    if (subtitleInput && !subtitleInput.matches(':focus')) subtitleInput.value = cfg.hotelSubtitle || '';
    if (currInput && !currInput.matches(':focus')) currInput.value = cfg.currency;
    if (addrInput && !addrInput.matches(':focus')) addrInput.value = cfg.hotelAddress || '';
    if (storeInput && !storeInput.matches(':focus')) storeInput.value = cfg.receivingStoreName || 'Central Store';
    if (storeLocsInput && !storeLocsInput.matches(':focus')) {
        const locs = Array.isArray(cfg.storeLocations) && cfg.storeLocations.length > 0 ? cfg.storeLocations : DEFAULT_STORE_LOCATIONS;
        storeLocsInput.value = locs.join(', ');
    }
    if (themeInput && !themeInput.matches(':focus')) themeInput.value = cfg.voucherTheme === 'green' ? 'green' : 'navy';
    if (footInput && !footInput.matches(':focus')) footInput.value = cfg.footerNote || '';
    const safeLogo = cfg.hotelLogoDataUrl && isSafeLogoDataUrl(cfg.hotelLogoDataUrl) ? cfg.hotelLogoDataUrl : '';
    if (logoDataInput) logoDataInput.value = safeLogo;
    if (logoPreview) {
        if (safeLogo) {
            logoPreview.src = safeLogo;
            logoPreview.classList.remove('hidden');
        } else {
            logoPreview.removeAttribute('src');
            logoPreview.classList.add('hidden');
        }
    }
    if (clearLogoBtn) clearLogoBtn.classList.toggle('hidden', !safeLogo);
    if (taxLabelInput && !taxLabelInput.matches(':focus')) taxLabelInput.value = cfg.taxLabel || 'VAT';
    if (defaultTaxInput && !defaultTaxInput.matches(':focus')) defaultTaxInput.value = Number(cfg.defaultTaxRate || 0);
    if (defaultWhtInput && !defaultWhtInput.matches(':focus')) defaultWhtInput.value = Number(cfg.defaultWhtRate || 0);
    if (rfqThresholdInput && !rfqThresholdInput.matches(':focus')) rfqThresholdInput.value = Number(cfg.rfqThresholdAmount ?? 25000);
    if (tier1Input && !tier1Input.matches(':focus')) tier1Input.value = Number(cfg.approvalTier1Max || 0);
    if (ecDatesInput && !ecDatesInput.matches(':focus')) ecDatesInput.checked = cfg.showEthiopianCalendar !== false;
    if (priceToleranceInput && !priceToleranceInput.matches(':focus')) priceToleranceInput.value = Number(cfg.priceAmendmentTolerancePct ?? 5);
    if (budgetReqsInput && !budgetReqsInput.matches(':focus')) budgetReqsInput.checked = cfg.budgetIncludeRequisitions !== false;
    if (budgetExcludeRestockInput && !budgetExcludeRestockInput.matches(':focus')) budgetExcludeRestockInput.checked = cfg.budgetExcludeStoreRestock !== false;
    if (budgetCarryoverInput && !budgetCarryoverInput.matches(':focus')) budgetCarryoverInput.checked = cfg.budgetCarryoverEnabled === true;
    renderAttachmentsConfigUI();
    renderEmailConfigUI();

    const taxLabelText = document.getElementById('req-tax-label-text');
    if (taxLabelText) taxLabelText.textContent = cfg.taxLabel || 'VAT';
    const vatPctLabel = document.getElementById('req-vat-pct-label');
    const effDefaultVat = Number(cfg.defaultTaxRate) > 0 ? Number(cfg.defaultTaxRate) : 15;
    if (vatPctLabel) vatPctLabel.textContent = String(effDefaultVat);
    document.querySelectorAll('.req-currency-inline').forEach(el => {
        el.textContent = cfg.currency;
    });

    const unitPriceHeader = document.getElementById('req-unit-price-header');
    if (unitPriceHeader) unitPriceHeader.textContent = `Unit Price (${cfg.currency})`;
    const budgetLabel = document.getElementById('budget-amount-label');
    if (budgetLabel) budgetLabel.textContent = `Budget Amount (${cfg.currency})`;

    // Refresh visible request form currency labels if initialized
    if (document.getElementById('items-container')) {
        document.querySelectorAll('#items-container .item-row').forEach(row => updateItemSubtotal(row));
    }
}

function money(amount) {
    return formatMoney(amount, getHotelSettings().currency);
}

// ============================================================================
// Loading Overlay
// ============================================================================

export function showLoadingOverlay() {
    const overlay = document.getElementById('loading-overlay');
    overlay.classList.remove('hidden', 'invisible');
    overlay.classList.add('opacity-100');
}

export function hideLoadingOverlay() {
    const overlay = document.getElementById('loading-overlay');
    overlay.classList.remove('opacity-100');
    overlay.classList.add('opacity-0', 'invisible');
    setTimeout(() => overlay.classList.add('hidden'), 300);
}

// ============================================================================
// Notifications
// ============================================================================

export function showNotification(message, isError = false) {
    const notification = document.getElementById('notification');
    if (!notification) return;
    notification.innerHTML = '';
    const p = document.createElement('p');
    p.id = 'notification-message';
    p.textContent = String(message ?? '');
    notification.appendChild(p);
    notification.className = `notification fixed bottom-5 right-5 text-white py-2 px-4 rounded-lg shadow-lg opacity-0 transform translate-y-10 z-[70] ${isError ? 'bg-red-500' : 'bg-green-500'}`;
    clearTimeout(state.notificationTimeout);
    setTimeout(() => { notification.classList.add('show'); }, 10);
    state.notificationTimeout = setTimeout(() => { notification.classList.remove('show'); }, 3500);
}

// ============================================================================
// Status Badge Helper
// ============================================================================

export function getStatusBadge(status) {
    const badgeConfigs = {
        'Pending': {
            classes: 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 border border-amber-300 dark:border-amber-700',
            icon: 'fa-clock'
        },
        'MD Approval Pending': {
            classes: 'bg-fuchsia-100 text-fuchsia-900 dark:bg-fuchsia-900/60 dark:text-fuchsia-200 border border-fuchsia-400 dark:border-fuchsia-600',
            icon: 'fa-user-shield'
        },
        'Approved': {
            classes: 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 border border-blue-300 dark:border-blue-700',
            icon: 'fa-check'
        },
        'Amendment Pending': {
            classes: 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-400 dark:border-amber-600',
            icon: 'fa-file-invoice-dollar'
        },
        'Qty Consent Pending': {
            classes: 'bg-orange-100 text-orange-900 dark:bg-orange-900/60 dark:text-orange-200 border border-orange-400 dark:border-orange-600',
            icon: 'fa-balance-scale-right'
        },
        'Ordered': {
            classes: 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 border border-purple-300 dark:border-purple-700',
            icon: 'fa-truck'
        },
        'Partially Issued': {
            classes: 'bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-200 border border-orange-300 dark:border-orange-700',
            icon: 'fa-boxes'
        },
        'Issued': {
            classes: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700',
            icon: 'fa-check-double'
        },
        'Completed': {
            classes: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700',
            icon: 'fa-clipboard-check'
        },
        'Partially Received': {
            classes: 'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200 border border-sky-300 dark:border-sky-700',
            icon: 'fa-dolly-flatbed'
        },
        'Received': {
            classes: 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200 border border-teal-300 dark:border-teal-700',
            icon: 'fa-warehouse'
        },
        'Rejected': {
            classes: 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200 border border-red-300 dark:border-red-700',
            icon: 'fa-times-circle'
        },
        'Cancelled': {
            classes: 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600',
            icon: 'fa-ban'
        }
    };
    const config = badgeConfigs[status] || {
        classes: 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200 border border-gray-300 dark:border-gray-600',
        icon: 'fa-circle'
    };
    return `<span class="inline-flex items-center px-2 py-0.5 text-xs font-semibold rounded-full ${config.classes}"><i class="fas ${config.icon} mr-1 text-[10px]"></i>${escapeHtml(status)}</span>`;
}

// ============================================================================
// Permissions & Role-based Visibility
// ============================================================================

/**
 * Checks whether a role has a given permission, using Firestore-saved permissions
 * or falling back to DEFAULT_ROLE_PERMISSIONS.
 */
export function hasPermission(role, permissionName) {
    const norm = normalizeRole(role);
    if (norm === 'System Administrator') return true;
    const altRole = norm === 'Storekeeper' ? 'Store Keeper' : null;
    const sysPerms = state.rolePermissions && Array.isArray(state.rolePermissions['System Administrator'])
        ? state.rolePermissions['System Administrator']
        : null;

    if (sysPerms && !sysPerms.includes(permissionName)) {
        const legacyParent = LEGACY_PERMISSION_FALLBACK[permissionName];
        if (permissionName === 'manage_vendors' || permissionName === 'approve_requisitions' || legacyParent === null) {
            return (DEFAULT_ROLE_PERMISSIONS[norm] || (altRole ? DEFAULT_ROLE_PERMISSIONS[altRole] : []) || []).includes(permissionName);
        }
        if (legacyParent) {
            const rolePerms = (state.rolePermissions[norm] || (altRole ? state.rolePermissions[altRole] : null) || DEFAULT_ROLE_PERMISSIONS[norm] || []);
            return Array.isArray(rolePerms) && rolePerms.includes(legacyParent);
        }
    }

    const permissions = (state.rolePermissions && state.rolePermissions[norm])
        ? state.rolePermissions[norm]
        : (altRole && state.rolePermissions && state.rolePermissions[altRole])
            ? state.rolePermissions[altRole]
            : (DEFAULT_ROLE_PERMISSIONS[norm] || (altRole ? DEFAULT_ROLE_PERMISSIONS[altRole] : []) || []);
    return Array.isArray(permissions) && permissions.includes(permissionName);
}

/**
 * Returns true if the role can approve either external Purchase Orders or Store Requisitions.
 */
export function hasAnyApprovalPermission(role) {
    return hasPermission(role, 'approve_requests') || hasPermission(role, 'approve_requisitions');
}

/**
 * Checks whether a role is authorized to approve/reject a specific request document.
 */
export function canApproveRequest(role, req) {
    if (!req) return false;
    if (req.status === 'MD Approval Pending') {
        return normalizeRole(role) === 'System Administrator';
    }
    return isExternalOrder(req)
        ? hasPermission(role, 'approve_requests')
        : hasPermission(role, 'approve_requisitions');
}

/**
 * Returns true if a request belongs in the signed-in user's Approvals queue and badge count
 * (includes Pending, Amendment Pending, MD Approval Pending, and Qty Consent Pending POs/WOs for roles with override_qty_consent).
 */
export function isRequestInApprovalsQueue(role, req) {
    if (!req) return false;
    if (req.status === 'Pending' || req.status === 'Amendment Pending' || req.status === 'MD Approval Pending') {
        return canApproveRequest(role, req);
    }
    if (req.status === 'Qty Consent Pending' && isExternalOrder(req)) {
        return hasPermission(role, 'override_qty_consent');
    }
    return false;
}

export function hasHotelWideStockVisibility(role = state.userRole) {
    return hasPermission(role, 'view_all_low_stock') ||
        INVENTORY_ACCESS_PERMISSIONS.some(p => hasPermission(role, p)) ||
        hasAnyApprovalPermission(role);
}

export function getScopedLowStockItems(inventory = state.inventoryItemsCache || []) {
    const items = Array.isArray(inventory) ? inventory : [];
    const lowAll = items.filter(i => Number(i?.stock || 0) < Number(i?.min || 0));
    if (hasHotelWideStockVisibility(state.userRole)) {
        return lowAll;
    }
    return lowAll.filter(i => doesInventoryMatchDepartment(i, state.userDepartment));
}

export function showLowStockModal() {
    const modal = document.getElementById('low-stock-modal');
    if (!modal) return;
    const isHotelWide = hasHotelWideStockVisibility(state.userRole);
    const lowItems = getScopedLowStockItems(state.inventoryItemsCache || []);
    const deptLabel = state.userDepartment || 'Department';
    const scopeTitle = isHotelWide ? 'All Store Low Stock Items' : `${deptLabel} Department Low Stock`;

    const rowsHtml = lowItems.length === 0
        ? `<div class="p-8 text-center text-sm text-gray-500 dark:text-gray-400">
               <i class="fas fa-check-circle text-3xl text-emerald-500 mb-2"></i>
               <p class="font-semibold">All ${isHotelWide ? 'store' : escapeHtml(deptLabel) + ' department'} stock levels are healthy!</p>
           </div>`
        : `<div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
               <table class="min-w-full text-xs">
                   <thead class="bg-gray-50 dark:bg-gray-750 text-gray-500 dark:text-gray-400 uppercase border-b border-gray-200 dark:border-gray-700">
                       <tr>
                           <th class="py-2.5 px-3 text-left">Item</th>
                           <th class="py-2.5 px-3 text-left">Category</th>
                           <th class="py-2.5 px-3 text-center">In Store</th>
                           <th class="py-2.5 px-3 text-center">Min Level</th>
                           <th class="py-2.5 px-3 text-center">Deficit</th>
                       </tr>
                   </thead>
                   <tbody class="divide-y divide-gray-150 dark:divide-gray-700/60 bg-white dark:bg-gray-800">
                       ${lowItems.map(it => {
                           const stock = Number(it.stock || 0);
                           const min = Number(it.min || 0);
                           const unit = escapeHtml(it.unit || 'units');
                           const deficit = roundQty(Math.max(0, min - stock));
                           return `
                               <tr>
                                   <td class="py-2 px-3 font-semibold text-gray-900 dark:text-gray-100">${escapeHtml(it.name)}</td>
                                   <td class="py-2 px-3 text-gray-600 dark:text-gray-300">${escapeHtml(it.category || 'General')}</td>
                                   <td class="py-2 px-3 text-center font-bold ${stock <= 0 ? 'text-rose-600' : 'text-amber-600'}">${stock} ${unit}</td>
                                   <td class="py-2 px-3 text-center text-gray-500 dark:text-gray-400">${min} ${unit}</td>
                                   <td class="py-2 px-3 text-center font-bold text-rose-600 dark:text-rose-400">-${deficit} ${unit}</td>
                               </tr>
                           `;
                       }).join('')}
                   </tbody>
               </table>
           </div>`;

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-2xl transition-colors duration-300 overflow-hidden mx-4 max-h-[85vh] flex flex-col">
            <div class="p-4 sm:p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750 shrink-0">
                <div>
                    <h3 class="text-base sm:text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                        <i class="fas fa-exclamation-triangle mr-2 text-amber-500"></i> ${escapeHtml(scopeTitle)}
                    </h3>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">${isHotelWide ? 'Showing all low-stock SKUs across the hotel store.' : `Scoped strictly to your department (${escapeHtml(deptLabel)}).`}</p>
                </div>
                <button type="button" id="close-low-stock-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="p-4 sm:p-5 overflow-y-auto flex-1">
                ${rowsHtml}
            </div>
            <div class="p-3.5 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-750 flex justify-end">
                <button type="button" id="close-low-stock-modal-footer-btn" class="px-4 py-2 bg-hotel-primary hover:bg-hotel-secondary text-white rounded-md text-xs font-semibold transition-colors">Close</button>
            </div>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-low-stock-modal-btn')?.addEventListener('click', hideLowStockModal);
    document.getElementById('close-low-stock-modal-footer-btn')?.addEventListener('click', hideLowStockModal);
}

export function hideLowStockModal() {
    const modal = document.getElementById('low-stock-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

/**
 * Returns true if the role should load and view all departments' requests across the hotel.
 * Note: 'view_reports' allows viewing/exporting Reports over whatever requests the user can access
 * and does NOT imply cross-department access without 'view_all_requests'.
 */
export function canUserViewAllRequests(role = state.userRole) {
    return hasPermission(role, 'view_all_requests') ||
        hasAnyApprovalPermission(role) ||
        hasPermission(role, 'manage_inventory') ||
        hasPermission(role, 'issue_store_stock') ||
        hasPermission(role, 'receive_po_goods');
}

/**
 * Returns current list of hotel departments (from Firestore or default DEPARTMENTS).
 */
export function getActiveDepartments() {
    if (Array.isArray(state.departmentsCache) && state.departmentsCache.length > 0) {
        return state.departmentsCache.map(d => d.name || d.id);
    }
    return DEPARTMENTS;
}

/**
 * Returns the active, ordered list of role/department permission columns (from settings/roles or default ROLES).
 * System Administrator is always present last and locked.
 */
export function getActiveRoles() {
    return resolveActiveRoles(state.rolesCache, ROLES);
}

/**
 * Refreshes role dropdowns (#new-user-role, #add-role-clone-select), department role suggestions,
 * and the 'Migrate User Staff' button state.
 */
export function refreshRoleSelects() {
    const activeRoles = getActiveRoles();
    const isAdminUser = normalizeRole(state.userRole) === 'System Administrator';

    const newUserRoleEl = document.getElementById('new-user-role');
    if (newUserRoleEl) {
        const curr = newUserRoleEl.value;
        const allowed = isAdminUser ? activeRoles : activeRoles.filter(r => !isProtectedSystemRole(r));
        newUserRoleEl.innerHTML = allowed.map(r =>
            `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`
        ).join('');
        if (curr && allowed.includes(curr)) newUserRoleEl.value = curr;
    }

    const cloneSelectEl = document.getElementById('add-role-clone-select');
    if (cloneSelectEl) {
        const curr = cloneSelectEl.value;
        const nonAdminRoles = activeRoles.filter(r => !isProtectedSystemRole(r));
        cloneSelectEl.innerHTML = `<option value="">Basic (Create Requests only)</option>` +
            nonAdminRoles.map(r => `<option value="${escapeHtml(r)}">Copy from ${escapeHtml(buildShortRoleLabel(r))}</option>`).join('');
        if (curr && (curr === '' || nonAdminRoles.includes(curr))) cloneSelectEl.value = curr;
    }

    const deptSuggestEl = document.getElementById('add-role-dept-suggestions');
    if (deptSuggestEl) {
        const existingLower = new Set(activeRoles.map(r => r.toLowerCase()));
        deptSuggestEl.innerHTML = getActiveDepartments()
            .filter(d => !existingLower.has(normalizeRole(d).toLowerCase()))
            .map(d => `<option value="${escapeHtml(d)}"></option>`)
            .join('');
    }

    const migrateBtn = document.getElementById('migrate-user-staff-btn');
    if (migrateBtn) {
        const genericUserCount = (state.allUsersCache || []).filter(u =>
            u && u.status !== 'Deleted' && normalizeRole(u.role) === 'User' && String(u.department || '').trim()
        ).length;
        migrateBtn.innerHTML = `<i class="fas fa-users-cog mr-1"></i>Migrate 'User' Staff &rarr; Dept${genericUserCount > 0 ? ` (${genericUserCount})` : ''}`;
        migrateBtn.disabled = genericUserCount === 0;
        migrateBtn.classList.toggle('opacity-50', genericUserCount === 0);
        migrateBtn.classList.toggle('cursor-not-allowed', genericUserCount === 0);
    }
}

/**
 * Refreshes all department dropdown selects across the application.
 */
export function refreshDepartmentSelects() {
    const activeDepts = getActiveDepartments();
    const optionsHtml = activeDepts.map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');

    const reqDept = document.getElementById('req-department');
    if (reqDept) {
        const curr = reqDept.value;
        reqDept.innerHTML = optionsHtml;
        if (curr && activeDepts.includes(curr)) reqDept.value = curr;
    }

    const overrideSelect = document.getElementById('req-department-override');
    if (overrideSelect) {
        const curr = overrideSelect.value;
        overrideSelect.innerHTML = optionsHtml;
        if (curr && activeDepts.includes(curr)) overrideSelect.value = curr;
    }

    const newUserDept = document.getElementById('new-user-department');
    if (newUserDept) {
        const curr = newUserDept.value;
        newUserDept.innerHTML = optionsHtml;
        if (curr && activeDepts.includes(curr)) newUserDept.value = curr;
    }

    const budgetDept = document.getElementById('budget-department');
    if (budgetDept) {
        const curr = budgetDept.value;
        budgetDept.innerHTML = optionsHtml;
        if (curr && activeDepts.includes(curr)) budgetDept.value = curr;
    }

    const editUserDept = document.getElementById('edit-user-department');
    if (editUserDept) {
        const curr = editUserDept.value;
        editUserDept.innerHTML = optionsHtml;
        if (curr && activeDepts.includes(curr)) editUserDept.value = curr;
    }
}

export function updateUIVisibility() {
    // Permission map for primary navigation sections
    const sectionPermissionMap = {
        'new-request': 'create_request',
        'approvals': ['approve_requests', 'approve_requisitions', 'override_qty_consent'],
        'budgeting': ['view_budgets', 'manage_budgets'],
        'inventory': INVENTORY_ACCESS_PERMISSIONS,
        'vendors': ['view_vendors', 'manage_vendors'],
        'reports': 'view_reports',
        'user-management': 'manage_users',
        'settings': ['manage_settings', 'manage_departments', 'manage_roles_permissions', 'archive_requests', 'manage_backups']
    };

    // Update navigation items based on dynamic role permissions
    document.querySelectorAll('.nav-link[data-section]').forEach(link => {
        const section = link.dataset.section;
        const requiredPerm = sectionPermissionMap[section];
        const li = link.closest('li');
        if (li && requiredPerm) {
            const hasAccess = Array.isArray(requiredPerm)
                ? requiredPerm.some(p => hasPermission(state.userRole, p))
                : hasPermission(state.userRole, requiredPerm);
            li.style.display = hasAccess ? 'list-item' : 'none';
        }
    });

    // Update elements with .requires-role or data-permission
    document.querySelectorAll('.requires-role').forEach(el => {
        if (el.tagName === 'LI' && el.querySelector('.nav-link[data-section]')) {
            // Handled above
            return;
        }

        let isVisible = false;
        const normUserRole = normalizeRole(state.userRole);
        if (normUserRole === 'System Administrator') {
            isVisible = true;
        } else if (el.dataset.permission) {
            const perms = el.dataset.permission.split(',').map(p => p.trim()).filter(Boolean);
            isVisible = perms.some(p => hasPermission(state.userRole, p));
        } else if (el.dataset.role) {
            const requiredRoles = el.dataset.role.split(',').map(r => normalizeRole(r.trim()));
            isVisible = requiredRoles.includes(normUserRole);
        }

        if (isVisible) {
            if (el.tagName === 'LI') el.style.display = 'list-item';
            else if (el.tagName === 'TH' || el.tagName === 'TD') el.style.display = 'table-cell';
            else el.style.display = 'flex';
        } else {
            el.style.display = 'none';
        }
    });

    // Sync quick-create controls (floating desktop button & mobile bottom CTA)
    const canCreate = hasPermission(state.userRole, 'create_request');
    const fabBtn = document.querySelector('.floating-action-btn');
    if (fabBtn) fabBtn.style.display = canCreate ? 'flex' : 'none';
    const mobileCta = document.querySelector('#mobile-bottom-nav .mobile-nav-cta');
    if (mobileCta) mobileCta.classList.toggle('hidden', !canCreate);

    // Context-aware 4th slot in Mobile Bottom Navigation (keep total bar <= 5 tabs)
    const mobileStoreBtn = document.getElementById('mobile-nav-store');
    const mobileApprovalsBtn = document.getElementById('mobile-nav-approvals');
    const mobileReportsBtn = document.getElementById('mobile-nav-reports');
    if (mobileStoreBtn && mobileApprovalsBtn && mobileReportsBtn) {
        const canStore = INVENTORY_ACCESS_PERMISSIONS.some(p => hasPermission(state.userRole, p));
        const canApprove = hasAnyApprovalPermission(state.userRole) || hasPermission(state.userRole, 'override_qty_consent');
        const canReports = hasPermission(state.userRole, 'view_reports');

        mobileStoreBtn.classList.toggle('hidden', !canStore);
        mobileApprovalsBtn.classList.toggle('hidden', canStore || !canApprove);
        mobileReportsBtn.classList.toggle('hidden', canStore || canApprove || !canReports);
    }
}

// ============================================================================
// Settings — Departments & Permissions Matrix
// ============================================================================

/**
 * Renders the active departments list in the Settings section.
 */
export function renderDepartmentsList() {
    const container = document.getElementById('departments-list-container');
    const badge = document.getElementById('dept-count-badge');
    if (!container) return;

    const activeDepts = getActiveDepartments();
    if (badge) badge.textContent = `${activeDepts.length} Department${activeDepts.length === 1 ? '' : 's'}`;

    if (activeDepts.length === 0) {
        container.innerHTML = `
            <div class="text-center py-8 text-gray-400 text-xs">
                <i class="fas fa-building text-2xl mb-2 opacity-50"></i>
                <p>No departments configured.</p>
            </div>
        `;
        return;
    }

    const usersByDept = (state.allUsersCache || []).reduce((acc, u) => {
        if (u.department) acc[u.department] = (acc[u.department] || 0) + 1;
        return acc;
    }, {});

    const reqsByDept = (state.allRequestsCache || []).reduce((acc, r) => {
        if (r.department) acc[r.department] = (acc[r.department] || 0) + 1;
        return acc;
    }, {});

    container.innerHTML = activeDepts.map(dept => {
        const userCount = usersByDept[dept] || 0;
        const reqCount = reqsByDept[dept] || 0;

        return `
            <div class="px-4 py-3 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-gray-750 transition-colors">
                <div class="flex items-center space-x-3">
                    <div class="w-8 h-8 rounded-lg bg-hotel-primary/10 dark:bg-hotel-primary/20 text-hotel-primary dark:text-blue-300 flex items-center justify-center font-bold text-xs">
                        <i class="fas fa-hotel text-xs"></i>
                    </div>
                    <div>
                        <div class="text-sm font-semibold text-gray-800 dark:text-gray-100">${escapeHtml(dept)}</div>
                        <div class="text-xs text-gray-500 dark:text-gray-400">
                            <span>${userCount} staff</span> • <span>${reqCount} requests</span>
                        </div>
                    </div>
                </div>
                <div class="flex items-center space-x-2">
                    <button type="button" class="delete-dept-btn p-1.5 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors rounded hover:bg-red-50 dark:hover:bg-red-950/40" data-department="${escapeHtml(dept)}" title="Delete Department">
                        <i class="fas fa-trash-alt text-xs"></i>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

/**
 * Updates live role grant count headers & summary chips in the Permissions Matrix card.
 */
export function syncPermissionMatrixSummary() {
    const matrixForm = document.getElementById('permissions-matrix-form');
    if (!matrixForm) return;
    const total = AVAILABLE_PERMISSIONS.length;
    const roles = getActiveRoles();
    const summaryChips = document.getElementById('role-perm-summary-chips');
    const chipHtml = [];

    const allCheckboxes = Array.from(matrixForm.querySelectorAll('.perm-checkbox'));
    const allCountSpans = Array.from(matrixForm.querySelectorAll('.perm-cat-count'));

    roles.forEach(role => {
        const checkboxes = allCheckboxes.filter(cb => cb.dataset.role === role);
        const checkedCount = isProtectedSystemRole(role)
            ? total
            : checkboxes.filter(cb => cb.checked).length;
        const countEl = Array.from(matrixForm.querySelectorAll('.perm-role-count')).find(el => el.dataset.role === role);
        if (countEl) countEl.textContent = `${checkedCount}/${total}`;
        chipHtml.push(`
            <button type="button" class="perm-jump-role-chip inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition-colors ${role === activePermFocusRole && activePermViewMode === 'focus' ? 'border-hotel-primary bg-hotel-primary/10 dark:border-hotel-accent dark:bg-hotel-accent/20 ring-1 ring-hotel-primary/40 dark:ring-hotel-accent/40' : 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-750 hover:border-hotel-accent'} text-gray-700 dark:text-gray-200 font-medium" data-role="${escapeHtml(role)}" title="Edit ${escapeHtml(role)} in Single Role Focus">
                <span>${escapeHtml(buildShortRoleLabel(role))}</span>
                <span class="font-bold text-hotel-primary dark:text-hotel-accent">${checkedCount}/${total}</span>
            </button>
        `);
    });

    if (summaryChips) summaryChips.innerHTML = chipHtml.join('');

    PERMISSION_CATEGORIES.forEach(cat => {
        roles.forEach(role => {
            if (isProtectedSystemRole(role)) return;
            const catBoxes = allCheckboxes.filter(cb => cb.dataset.category === cat.id && cb.dataset.role === role);
            const catChecked = catBoxes.filter(cb => cb.checked).length;
            const countSpan = allCountSpans.find(sp => sp.dataset.category === cat.id && sp.dataset.role === role);
            if (countSpan) countSpan.textContent = `${catChecked}/${catBoxes.length}`;
        });
    });

    const unsavedEl = document.getElementById('perm-unsaved-badge');
    if (unsavedEl) unsavedEl.classList.toggle('hidden', !permMatrixDirty);

    // Sync Focus role dropdown counts live
    const focusSel = document.getElementById('perm-focus-role-select');
    if (focusSel) {
        Array.from(focusSel.options).forEach(opt => {
            const r = opt.value;
            const boxes = allCheckboxes.filter(cb => cb.dataset.role === r);
            const cnt = isProtectedSystemRole(r) ? total : boxes.filter(cb => cb.checked).length;
            opt.textContent = `${buildShortRoleLabel(r)} (${cnt}/${total})`;
        });
    }
    const focusCountEl = document.getElementById('perm-focus-role-count');
    if (focusCountEl && activePermFocusRole) {
        const boxes = allCheckboxes.filter(cb => cb.dataset.role === activePermFocusRole);
        const cnt = isProtectedSystemRole(activePermFocusRole) ? total : boxes.filter(cb => cb.checked).length;
        focusCountEl.textContent = `${cnt} of ${total} enabled`;
    }
    const focusBarEl = document.getElementById('perm-focus-role-progress');
    if (focusBarEl && activePermFocusRole) {
        const boxes = allCheckboxes.filter(cb => cb.dataset.role === activePermFocusRole);
        const cnt = isProtectedSystemRole(activePermFocusRole) ? total : boxes.filter(cb => cb.checked).length;
        focusBarEl.style.width = `${total > 0 ? Math.round((cnt / total) * 100) : 0}%`;
    }
}

let activePermCategoryFilter = 'all';
let activePermLevelFilter = 'all';
let activePermViewMode = (typeof window !== 'undefined' && window.innerWidth < 1024) ? 'focus' : 'matrix';
let activePermFocusRole = '';
let permMatrixDirty = false;
let pendingPermDraft = null;

export function clearPermissionsDirtyState() {
    permMatrixDirty = false;
    pendingPermDraft = null;
    const unsavedEl = document.getElementById('perm-unsaved-badge');
    if (unsavedEl) unsavedEl.classList.add('hidden');
}

function capturePermDraftFromDom() {
    const tbody = document.getElementById('permissions-matrix-body');
    if (!tbody) return;
    const map = new Map();
    tbody.querySelectorAll('.perm-checkbox').forEach(cb => {
        const r = cb.dataset.role;
        const p = cb.dataset.permission;
        if (!r || !p) return;
        if (!map.has(r)) map.set(r, new Set());
        if (cb.checked) map.get(r).add(p);
    });
    pendingPermDraft = map;
}

function isPermCheckedInView(role, permId) {
    if (isProtectedSystemRole(role)) return true;
    if (pendingPermDraft && pendingPermDraft.has(role)) {
        return pendingPermDraft.get(role).has(permId);
    }
    return hasPermission(role, permId);
}

function markPermDirty() {
    permMatrixDirty = true;
    capturePermDraftFromDom();
}

export function setPermissionsViewMode(mode, focusRole = '') {
    activePermViewMode = mode === 'focus' ? 'focus' : 'matrix';
    if (focusRole) activePermFocusRole = focusRole;
    syncPermissionsViewModeUI();
    if (activePermViewMode === 'focus') renderPermFocusPanel();
    filterPermissionsMatrixRows();
    syncPermissionMatrixSummary();
}

function syncPermissionsViewModeUI() {
    const focusPanel = document.getElementById('perm-focus-panel');
    const matrixWrap = document.getElementById('perm-matrix-wrap');
    const focusBtn = document.getElementById('perm-mode-focus-btn');
    const matrixBtn = document.getElementById('perm-mode-matrix-btn');
    const isFocus = activePermViewMode === 'focus';
    if (focusPanel) focusPanel.classList.toggle('hidden', !isFocus);
    if (matrixWrap) matrixWrap.classList.toggle('hidden', isFocus);
    if (focusBtn) {
        focusBtn.className = `perm-view-mode-btn flex-1 sm:flex-none px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${isFocus ? 'bg-white dark:bg-gray-800 text-hotel-primary dark:text-hotel-accent shadow-sm' : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'}`;
    }
    if (matrixBtn) {
        matrixBtn.className = `perm-view-mode-btn flex-1 sm:flex-none px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${!isFocus ? 'bg-white dark:bg-gray-800 text-hotel-primary dark:text-hotel-accent shadow-sm' : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white'}`;
    }
}

export function filterPermissionsMatrixRows() {
    const searchVal = (document.getElementById('perm-search-input')?.value || '').trim().toLowerCase();
    const tbody = document.getElementById('permissions-matrix-body');
    const focusPanel = document.getElementById('perm-focus-panel');

    let totalVisible = 0;
    let totalAll = AVAILABLE_PERMISSIONS.length;

    if (tbody) {
        const rows = Array.from(tbody.querySelectorAll('tr.perm-row'));
        totalAll = rows.length || totalAll;
        const categoryVisibleCounts = new Map();

        rows.forEach(row => {
            const cat = row.dataset.category || '';
            const lvl = row.dataset.level || '';
            const text = (row.dataset.search || '').toLowerCase();
            const catMatch = activePermCategoryFilter === 'all' || cat === activePermCategoryFilter;
            const lvlMatch = activePermLevelFilter === 'all' || lvl === activePermLevelFilter;
            const textMatch = !searchVal || text.includes(searchVal);
            const visible = catMatch && lvlMatch && textMatch;
            row.classList.toggle('hidden', !visible);
            if (visible) {
                totalVisible += 1;
                categoryVisibleCounts.set(cat, (categoryVisibleCounts.get(cat) || 0) + 1);
            }
        });

        tbody.querySelectorAll('tr.perm-category-header').forEach(hdr => {
            const cat = hdr.dataset.category || '';
            hdr.classList.toggle('hidden', (categoryVisibleCounts.get(cat) || 0) === 0);
        });
    }

    if (focusPanel) {
        const focusRows = Array.from(focusPanel.querySelectorAll('.perm-focus-row'));
        const focusCatCounts = new Map();
        focusRows.forEach(row => {
            const cat = row.dataset.category || '';
            const lvl = row.dataset.level || '';
            const text = (row.dataset.search || '').toLowerCase();
            const catMatch = activePermCategoryFilter === 'all' || cat === activePermCategoryFilter;
            const lvlMatch = activePermLevelFilter === 'all' || lvl === activePermLevelFilter;
            const textMatch = !searchVal || text.includes(searchVal);
            const visible = catMatch && lvlMatch && textMatch;
            row.classList.toggle('hidden', !visible);
            if (visible) focusCatCounts.set(cat, (focusCatCounts.get(cat) || 0) + 1);
        });
        focusPanel.querySelectorAll('.perm-focus-cat-card').forEach(card => {
            const cat = card.dataset.category || '';
            card.classList.toggle('hidden', (focusCatCounts.get(cat) || 0) === 0);
        });
    }

    const countEl = document.getElementById('perm-visible-count');
    if (countEl) {
        countEl.textContent = `Showing ${totalVisible} of ${totalAll} permissions`;
    }
}

function renderPermFocusPanel() {
    const panel = document.getElementById('perm-focus-panel');
    if (!panel) return;
    const roles = getActiveRoles();
    if (!activePermFocusRole || !roles.includes(activePermFocusRole)) {
        activePermFocusRole = roles.find(r => !isProtectedSystemRole(r)) || roles[0];
    }
    const role = activePermFocusRole;
    const isAdmin = isProtectedSystemRole(role);
    const total = AVAILABLE_PERMISSIONS.length;
    const enabledCount = isAdmin
        ? total
        : AVAILABLE_PERMISSIONS.filter(p => isPermCheckedInView(role, p.id)).length;
    const pct = total > 0 ? Math.round((enabledCount / total) * 100) : 0;

    const levelClasses = {
        'Basic': 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600',
        'Operational': 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 border-blue-300 dark:border-blue-700',
        'Supervisory': 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 border-amber-300 dark:border-amber-700',
        'Executive': 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 border-purple-300 dark:border-purple-700',
        'Critical': 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200 border-rose-300 dark:border-rose-700'
    };
    const catIconClasses = {
        blue: 'text-blue-600 dark:text-blue-400',
        amber: 'text-amber-600 dark:text-amber-400',
        purple: 'text-purple-600 dark:text-purple-400',
        emerald: 'text-emerald-600 dark:text-emerald-400',
        teal: 'text-teal-600 dark:text-teal-400',
        rose: 'text-rose-600 dark:text-rose-400'
    };

    const roleIdx = Math.max(0, roles.indexOf(role));
    const prevRole = roles[(roleIdx - 1 + roles.length) % roles.length];
    const nextRole = roles[(roleIdx + 1) % roles.length];

    const roleSelectOpts = roles.map(r => {
        const cnt = isProtectedSystemRole(r) ? total : AVAILABLE_PERMISSIONS.filter(p => isPermCheckedInView(r, p.id)).length;
        return `<option value="${escapeHtml(r)}" ${r === role ? 'selected' : ''}>${escapeHtml(buildShortRoleLabel(r))} (${cnt}/${total})</option>`;
    }).join('');

    const copyOpts = roles.filter(r => r !== role).map(r =>
        `<option value="${escapeHtml(r)}">${escapeHtml(buildShortRoleLabel(r))}</option>`
    ).join('');

    const catCardsHtml = PERMISSION_CATEGORIES.map(cat => {
        const catPerms = AVAILABLE_PERMISSIONS.filter(p => p.category === cat.id);
        if (catPerms.length === 0) return '';
        const catOn = isAdmin ? catPerms.length : catPerms.filter(p => isPermCheckedInView(role, p.id)).length;
        const iconCls = catIconClasses[cat.color] || 'text-gray-500';
        const rowsHtml = catPerms.map(perm => {
            const isChecked = isPermCheckedInView(role, perm.id);
            const lvlBadgeCls = levelClasses[perm.level] || levelClasses['Basic'];
            const scopeLabel = perm.scope === 'UI + DB' ? 'UI + DB' : 'UI';
            const scopeCls = perm.scope === 'UI + DB'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                : 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800';
            const searchBlob = `${perm.label} ${perm.desc} ${perm.level} ${cat.label} ${perm.id} ${scopeLabel}`;
            return `<label class="perm-focus-row w-full max-w-full min-w-0 flex items-center justify-between gap-3 p-3.5 min-h-[58px] border-t border-gray-100 dark:border-gray-700/80 ${isAdmin ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-blue-50/50 dark:hover:bg-blue-950/25 active:bg-blue-50 dark:active:bg-blue-950/40'} transition-colors" data-category="${escapeHtml(cat.id)}" data-level="${escapeHtml(perm.level)}" data-search="${escapeHtml(searchBlob)}">
                <div class="min-w-0 flex-1 overflow-hidden">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <span class="text-sm sm:text-xs font-semibold text-gray-800 dark:text-gray-100 leading-snug break-words">${escapeHtml(perm.label)}</span>
                        <span class="inline-flex px-1.5 py-0.5 rounded-full text-[9px] font-bold border ${lvlBadgeCls}">${escapeHtml(perm.level)}</span>
                        <span class="inline-flex px-1.5 py-0.5 rounded text-[9px] font-semibold border ${scopeCls}">${escapeHtml(scopeLabel)}</span>
                    </div>
                    <p class="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-snug break-words">${escapeHtml(perm.desc)}</p>
                </div>
                <span class="perm-switch">
                    <input type="checkbox" class="perm-focus-switch" data-role="${escapeHtml(role)}" data-permission="${escapeHtml(perm.id)}" data-category="${escapeHtml(cat.id)}" ${isChecked ? 'checked' : ''} ${isAdmin ? 'disabled' : ''}>
                    <span class="perm-switch-track"><span class="perm-switch-thumb"></span></span>
                </span>
            </label>`;
        }).join('');

        return `<div class="perm-focus-cat-card min-w-0 max-w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 overflow-hidden shadow-sm" data-category="${escapeHtml(cat.id)}">
            <div class="px-3.5 py-2.5 bg-gray-50 dark:bg-gray-750 flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0">
                    <i class="fas ${escapeHtml(cat.icon)} ${iconCls} shrink-0"></i>
                    <span class="text-xs font-bold uppercase tracking-wider text-gray-800 dark:text-gray-100 truncate">${escapeHtml(cat.label)}</span>
                    <span class="text-[11px] font-semibold text-gray-500 dark:text-gray-400 shrink-0">(${catOn}/${catPerms.length})</span>
                </div>
                ${isAdmin ? '<span class="text-[10px] font-bold text-purple-600 dark:text-purple-300">Locked Full Access</span>' : `
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" class="perm-focus-cat-set-btn px-2 py-1 rounded border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold hover:bg-emerald-100 dark:hover:bg-emerald-900/50" data-category="${escapeHtml(cat.id)}" data-action="all">Enable All</button>
                    <button type="button" class="perm-focus-cat-set-btn px-2 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-200 text-[10px] font-bold hover:bg-gray-100 dark:hover:bg-gray-600" data-category="${escapeHtml(cat.id)}" data-action="none">Clear</button>
                </div>`}
            </div>
            <div>${rowsHtml}</div>
        </div>`;
    }).join('');

    panel.innerHTML = `
        <div class="min-w-0 max-w-full p-3.5 rounded-xl border border-hotel-primary/25 dark:border-hotel-accent/30 bg-blue-50/40 dark:bg-slate-900/40 space-y-3">
            <div class="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end min-w-0">
                <div class="md:col-span-5 min-w-0">
                    <label for="perm-focus-role-select" class="block text-[10px] font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300 mb-1">Editing Role / Department (${roleIdx + 1} of ${roles.length})</label>
                    <div class="flex items-center gap-1.5 min-w-0">
                        <button type="button" class="perm-focus-pill shrink-0 w-10 h-10 inline-flex items-center justify-center rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-100 hover:border-hotel-accent" data-role="${escapeHtml(prevRole)}" title="Previous role (${escapeHtml(buildShortRoleLabel(prevRole))})" aria-label="Previous role"><i class="fas fa-chevron-left text-xs"></i></button>
                        <select id="perm-focus-role-select" class="flex-1 min-w-0 h-10 px-2.5 text-sm font-semibold border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100">${roleSelectOpts}</select>
                        <button type="button" class="perm-focus-pill shrink-0 w-10 h-10 inline-flex items-center justify-center rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-100 hover:border-hotel-accent" data-role="${escapeHtml(nextRole)}" title="Next role (${escapeHtml(buildShortRoleLabel(nextRole))})" aria-label="Next role"><i class="fas fa-chevron-right text-xs"></i></button>
                    </div>
                </div>
                <div class="md:col-span-4 min-w-0">
                    <label for="perm-focus-copy-select" class="block text-[10px] font-bold uppercase tracking-wider text-gray-600 dark:text-gray-300 mb-1">Quick Copy Permissions From</label>
                    <div class="flex gap-1.5 min-w-0">
                        <select id="perm-focus-copy-select" class="flex-1 min-w-0 h-10 px-2 text-xs border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100" ${isAdmin ? 'disabled' : ''}>${copyOpts}</select>
                        <button type="button" id="perm-focus-copy-btn" class="px-3 h-10 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold shrink-0 disabled:opacity-50" ${isAdmin ? 'disabled' : ''}>Copy</button>
                    </div>
                </div>
                <div class="md:col-span-3 flex items-center justify-between gap-2 min-w-0">
                    <div class="flex-1 min-w-0">
                        <div class="flex items-center justify-between text-[11px] font-bold text-gray-700 dark:text-gray-200 mb-1">
                            <span id="perm-focus-role-count">${enabledCount} of ${total} enabled</span>
                            <span>${pct}%</span>
                        </div>
                        <div class="w-full h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                            <div id="perm-focus-role-progress" class="h-full rounded-full bg-hotel-primary dark:bg-hotel-accent transition-all" style="width:${pct}%"></div>
                        </div>
                    </div>
                    ${isAdmin ? '' : `<button type="button" class="remove-role-btn shrink-0 w-10 h-10 inline-flex items-center justify-center rounded-lg border border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold" data-role="${escapeHtml(role)}" title="Remove ${escapeHtml(role)} role"><i class="fas fa-trash-alt"></i></button>`}
                </div>
            </div>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-3 min-w-0 max-w-full">${catCardsHtml}</div>
    `;
}

/**
 * Renders the classified, multi-level role permissions checkboxes matrix in Settings.
 */
export function renderPermissionsMatrix() {
    const tbody = document.getElementById('permissions-matrix-body');
    const thead = document.getElementById('permissions-matrix-thead');
    if (!tbody) return;

    const roles = getActiveRoles();
    refreshRoleSelects();

    const roleHeaderColor = (role) => {
        switch (role) {
            case 'System Administrator': return 'text-purple-700 dark:text-purple-300';
            case 'General Manager': return 'text-blue-700 dark:text-blue-300';
            case 'Finance Manager': return 'text-teal-700 dark:text-teal-300';
            case 'Storekeeper': return 'text-emerald-700 dark:text-emerald-300';
            case 'Purchasing': return 'text-amber-700 dark:text-amber-300';
            case 'User': return 'text-gray-600 dark:text-gray-300';
            default: return 'text-indigo-700 dark:text-indigo-300';
        }
    };

    if (thead) {
        const colsHtml = roles.map(role => {
            const protectedRole = isProtectedSystemRole(role);
            const removeBtn = protectedRole
                ? ''
                : `<button type="button" class="remove-role-btn ml-0.5 inline-flex items-center justify-center w-4 h-4 rounded-full text-gray-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition-colors" data-role="${escapeHtml(role)}" title="Remove ${escapeHtml(role)} column" aria-label="Remove role ${escapeHtml(role)}">&times;</button>`;
            return `<th class="px-1.5 py-3 text-center text-xs font-semibold ${roleHeaderColor(role)} uppercase tracking-wider whitespace-nowrap min-w-[92px]">
                <div class="inline-flex items-center justify-center gap-0.5">
                    <button type="button" class="perm-jump-role-chip hover:underline cursor-pointer" data-role="${escapeHtml(role)}" title="Open ${escapeHtml(role)} in Single Role Focus">${escapeHtml(buildShortRoleLabel(role))}</button>
                    ${removeBtn}
                </div>
                <span class="perm-role-count block text-[10px] font-normal opacity-80" data-role="${escapeHtml(role)}"></span>
            </th>`;
        }).join('');
        thead.innerHTML = `<tr>
            <th class="sticky left-0 z-30 bg-gray-50 dark:bg-gray-750 px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-300 uppercase tracking-wider min-w-[240px] max-w-[300px]">Capability, Category &amp; Level</th>
            ${colsHtml}
        </tr>`;
    }
    const levelClasses = {
        'Basic': 'bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600',
        'Operational': 'bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 border-blue-300 dark:border-blue-700',
        'Supervisory': 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 border-amber-300 dark:border-amber-700',
        'Executive': 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 border-purple-300 dark:border-purple-700',
        'Critical': 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200 border-rose-300 dark:border-rose-700'
    };
    const catIconClasses = {
        blue: 'text-blue-600 dark:text-blue-400',
        amber: 'text-amber-600 dark:text-amber-400',
        purple: 'text-purple-600 dark:text-purple-400',
        emerald: 'text-emerald-600 dark:text-emerald-400',
        teal: 'text-teal-600 dark:text-teal-400',
        rose: 'text-rose-600 dark:text-rose-400'
    };

    const tabsEl = document.getElementById('perm-category-tabs');
    if (tabsEl) {
        const tabDefs = [
            { id: 'all', label: `All (${AVAILABLE_PERMISSIONS.length})`, icon: 'fa-th-large' },
            ...PERMISSION_CATEGORIES.map(c => ({
                id: c.id,
                label: `${c.label} (${AVAILABLE_PERMISSIONS.filter(p => p.category === c.id).length})`,
                icon: c.icon
            }))
        ];
        tabsEl.innerHTML = tabDefs.map(t => {
            const isActive = activePermCategoryFilter === t.id;
            return `<button type="button" class="perm-cat-tab px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 ${isActive ? 'bg-hotel-primary text-white border-hotel-primary shadow-sm' : 'bg-gray-50 dark:bg-gray-750 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700'}" data-category="${escapeHtml(t.id)}"><i class="fas ${escapeHtml(t.icon)} text-[11px]"></i><span>${escapeHtml(t.label)}</span></button>`;
        }).join('');
    }

    const levelFiltersEl = document.getElementById('perm-level-filters');
    if (levelFiltersEl) {
        const lvlDefs = [{ id: 'all', label: 'All Levels' }, ...PERMISSION_LEVELS.map(l => ({ id: l, label: l }))];
        levelFiltersEl.innerHTML = `<span class="font-semibold text-gray-500 dark:text-gray-400 mr-1">Risk Level:</span>` + lvlDefs.map(ld => {
            const isActive = activePermLevelFilter === ld.id;
            const cls = isActive
                ? 'bg-slate-800 text-white border-slate-800 dark:bg-hotel-accent dark:text-slate-900 dark:border-hotel-accent'
                : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700';
            return `<button type="button" class="perm-level-btn px-2 py-0.5 rounded-full font-semibold border transition-colors ${cls}" data-level="${escapeHtml(ld.id)}">${escapeHtml(ld.label)}</button>`;
        }).join('');
    }

    const htmlChunks = [];
    PERMISSION_CATEGORIES.forEach(cat => {
        const catPerms = AVAILABLE_PERMISSIONS.filter(p => p.category === cat.id);
        if (catPerms.length === 0) return;

        const quickToggles = roles.map(role => {
            if (role === 'System Administrator') {
                return `<td class="px-2 py-2 text-center text-[10px] font-bold text-purple-600 dark:text-purple-300">All (${catPerms.length})</td>`;
            }
            return `<td class="px-2 py-2 text-center">
                <button type="button" class="perm-cat-toggle-btn text-[10px] font-semibold px-1.5 py-0.5 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-600 transition-colors" data-category="${escapeHtml(cat.id)}" data-role="${escapeHtml(role)}" title="Toggle all ${escapeHtml(cat.label)} permissions for ${escapeHtml(role)}">
                    <span class="perm-cat-count font-bold" data-category="${escapeHtml(cat.id)}" data-role="${escapeHtml(role)}">0/${catPerms.length}</span>
                </button>
            </td>`;
        }).join('');

        const iconColorCls = catIconClasses[cat.color] || 'text-gray-600 dark:text-gray-300';
        htmlChunks.push(`
            <tr class="perm-category-header bg-gray-100 dark:bg-gray-750" data-category="${escapeHtml(cat.id)}">
                <td class="sticky left-0 z-10 bg-gray-100 dark:bg-gray-750 px-4 py-2.5">
                    <div class="text-xs font-bold uppercase tracking-wider text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
                        <i class="fas ${escapeHtml(cat.icon)} ${iconColorCls}"></i>
                        <span>${escapeHtml(cat.label)}</span>
                        <span class="font-normal text-[11px] text-gray-500 dark:text-gray-400">(${catPerms.length})</span>
                    </div>
                    ${cat.desc ? `<div class="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 font-normal">${escapeHtml(cat.desc)}</div>` : ''}
                </td>
                ${quickToggles}
            </tr>
        `);

        catPerms.forEach(perm => {
            const cellsHtml = roles.map(role => {
                const isChecked = isPermCheckedInView(role, perm.id);
                const isAdmin = role === 'System Administrator';
                return `
                    <td class="p-0 text-center">
                        <label class="flex items-center justify-center min-h-[44px] min-w-[76px] w-full h-full ${isAdmin ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-blue-100/50 dark:hover:bg-blue-900/30'} transition-colors" title="${isAdmin ? 'System Administrator always has full access' : `${escapeHtml(role)} — ${escapeHtml(perm.label)}`}">
                            <input type="checkbox"
                                   class="perm-checkbox w-4 h-4 text-hotel-primary rounded border-gray-300 dark:border-gray-600 focus:ring-hotel-accent ${isAdmin ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}"
                                   data-role="${escapeHtml(role)}"
                                   data-permission="${escapeHtml(perm.id)}"
                                   data-category="${escapeHtml(cat.id)}"
                                   ${isChecked ? 'checked' : ''}
                                   ${isAdmin ? 'disabled' : ''}>
                        </label>
                    </td>
                `;
            }).join('');

            const lvlBadgeCls = levelClasses[perm.level] || levelClasses['Basic'];
            const scopeLabel = perm.scope === 'UI + DB' ? 'UI + DB' : 'UI';
            const scopeCls = perm.scope === 'UI + DB'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                : 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800';
            const searchBlob = `${perm.label} ${perm.desc} ${perm.level} ${cat.label} ${perm.id} ${scopeLabel}`;
            htmlChunks.push(`
                <tr class="perm-row group odd:bg-white even:bg-slate-50/70 dark:odd:bg-gray-800 dark:even:bg-gray-750/35 hover:bg-blue-50/75 dark:hover:bg-blue-950/35 transition-colors" data-category="${escapeHtml(cat.id)}" data-level="${escapeHtml(perm.level)}" data-search="${escapeHtml(searchBlob)}">
                    <td class="sticky left-0 z-10 bg-white dark:bg-gray-800 group-even:bg-slate-50 dark:group-even:bg-gray-750 group-hover:bg-blue-50 dark:group-hover:bg-slate-700 px-4 py-2.5 min-w-[240px] max-w-[300px]">
                        <div class="flex flex-wrap items-center gap-1.5">
                            <span class="text-xs font-semibold text-gray-800 dark:text-gray-100">${escapeHtml(perm.label)}</span>
                            <span class="inline-flex px-1.5 py-0.2 rounded-full text-[9px] font-bold border ${lvlBadgeCls}">${escapeHtml(perm.level)}</span>
                            <span class="inline-flex px-1.5 py-0.2 rounded text-[9px] font-semibold border ${scopeCls}" title="${perm.scope === 'UI + DB' ? 'Enforced in both interface and Firestore Security Rules' : 'Enforced in UI workflow visibility'}">${escapeHtml(scopeLabel)}</span>
                        </div>
                        <div class="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5">${escapeHtml(perm.desc)}</div>
                        <div class="text-[9px] font-mono text-gray-400 dark:text-gray-500 mt-0.5">${escapeHtml(perm.id)}</div>
                    </td>
                    ${cellsHtml}
                </tr>
            `);
        });
    });

    tbody.innerHTML = htmlChunks.join('');

    if (!tbody.dataset.permEventsBound) {
        tbody.dataset.permEventsBound = '1';
        tbody.addEventListener('change', (e) => {
            if (e.target.classList.contains('perm-checkbox')) {
                markPermDirty();
                syncPermissionMatrixSummary();
            }
        });
        tbody.addEventListener('click', (e) => {
            const btn = e.target.closest('.perm-cat-toggle-btn');
            if (!btn) return;
            const cat = btn.dataset.category;
            const role = btn.dataset.role;
            const targets = Array.from(tbody.querySelectorAll('.perm-checkbox'))
                .filter(cb => !cb.disabled && cb.dataset.category === cat && cb.dataset.role === role);
            if (targets.length === 0) return;
            const allChecked = targets.every(cb => cb.checked);
            targets.forEach(cb => { cb.checked = !allChecked; });
            markPermDirty();
            syncPermissionMatrixSummary();
        });
    }

    const focusPanel = document.getElementById('perm-focus-panel');
    if (focusPanel && !focusPanel.dataset.permFocusBound) {
        focusPanel.dataset.permFocusBound = '1';
        focusPanel.addEventListener('click', (e) => {
            const pill = e.target.closest('.perm-focus-pill');
            if (pill) {
                activePermFocusRole = pill.dataset.role || activePermFocusRole;
                renderPermFocusPanel();
                filterPermissionsMatrixRows();
                syncPermissionMatrixSummary();
                return;
            }
            const setBtn = e.target.closest('.perm-focus-cat-set-btn');
            if (setBtn) {
                const cat = setBtn.dataset.category;
                const enableAll = setBtn.dataset.action === 'all';
                const role = activePermFocusRole;
                if (!role || isProtectedSystemRole(role)) return;
                Array.from(tbody.querySelectorAll('.perm-checkbox'))
                    .filter(cb => !cb.disabled && cb.dataset.category === cat && cb.dataset.role === role)
                    .forEach(cb => { cb.checked = enableAll; });
                markPermDirty();
                renderPermFocusPanel();
                filterPermissionsMatrixRows();
                syncPermissionMatrixSummary();
                return;
            }
            if (e.target.closest('#perm-focus-copy-btn')) {
                const srcRole = document.getElementById('perm-focus-copy-select')?.value || '';
                const dstRole = activePermFocusRole;
                if (!srcRole || !dstRole || isProtectedSystemRole(dstRole)) return;
                const srcChecked = new Set(
                    Array.from(tbody.querySelectorAll('.perm-checkbox'))
                        .filter(cb => cb.dataset.role === srcRole && cb.checked)
                        .map(cb => cb.dataset.permission)
                );
                Array.from(tbody.querySelectorAll('.perm-checkbox'))
                    .filter(cb => !cb.disabled && cb.dataset.role === dstRole)
                    .forEach(cb => { cb.checked = srcChecked.has(cb.dataset.permission); });
                markPermDirty();
                renderPermFocusPanel();
                filterPermissionsMatrixRows();
                syncPermissionMatrixSummary();
                showNotification(`Copied ${srcChecked.size} permission(s) from ${buildShortRoleLabel(srcRole)} to ${buildShortRoleLabel(dstRole)} — click Save Permissions to apply.`);
            }
        });
        focusPanel.addEventListener('change', (e) => {
            if (e.target.id === 'perm-focus-role-select') {
                activePermFocusRole = e.target.value;
                renderPermFocusPanel();
                filterPermissionsMatrixRows();
                syncPermissionMatrixSummary();
                return;
            }
            if (e.target.classList.contains('perm-focus-switch')) {
                const role = e.target.dataset.role;
                const perm = e.target.dataset.permission;
                const match = Array.from(tbody.querySelectorAll('.perm-checkbox'))
                    .find(cb => cb.dataset.role === role && cb.dataset.permission === perm);
                if (match && !match.disabled) {
                    match.checked = e.target.checked;
                    markPermDirty();
                    syncPermissionMatrixSummary();
                    const cat = e.target.dataset.category;
                    const card = e.target.closest('.perm-focus-cat-card');
                    const catBoxes = Array.from(tbody.querySelectorAll('.perm-checkbox')).filter(cb => cb.dataset.role === role && cb.dataset.category === cat);
                    const catHdrSpan = card?.querySelector('div > span.text-gray-500');
                    if (catHdrSpan) catHdrSpan.textContent = `(${catBoxes.filter(c => c.checked).length}/${catBoxes.length})`;
                }
            }
        });
    }

    const modeToggle = document.getElementById('perm-view-toggle');
    if (modeToggle && !modeToggle.dataset.permModeBound) {
        modeToggle.dataset.permModeBound = '1';
        modeToggle.addEventListener('click', (e) => {
            const btn = e.target.closest('.perm-view-mode-btn');
            if (!btn) return;
            setPermissionsViewMode(btn.dataset.mode);
        });
    }

    const settingsSection = document.getElementById('settings');
    if (settingsSection && !settingsSection.dataset.permJumpBound) {
        settingsSection.dataset.permJumpBound = '1';
        settingsSection.addEventListener('click', (e) => {
            const chip = e.target.closest('.perm-jump-role-chip');
            if (!chip) return;
            setPermissionsViewMode('focus', chip.dataset.role || '');
        });
    }

    const tabsContainer = document.getElementById('perm-category-tabs');
    if (tabsContainer && !tabsContainer.dataset.permTabsBound) {
        tabsContainer.dataset.permTabsBound = '1';
        tabsContainer.addEventListener('click', (e) => {
            const tab = e.target.closest('.perm-cat-tab');
            if (!tab) return;
            activePermCategoryFilter = tab.dataset.category || 'all';
            renderPermissionsMatrix();
            filterPermissionsMatrixRows();
        });
    }

    const levelContainer = document.getElementById('perm-level-filters');
    if (levelContainer && !levelContainer.dataset.permLvlBound) {
        levelContainer.dataset.permLvlBound = '1';
        levelContainer.addEventListener('click', (e) => {
            const btn = e.target.closest('.perm-level-btn');
            if (!btn) return;
            activePermLevelFilter = btn.dataset.level || 'all';
            renderPermissionsMatrix();
            filterPermissionsMatrixRows();
        });
    }

    const searchInp = document.getElementById('perm-search-input');
    if (searchInp && !searchInp.dataset.permSearchBound) {
        searchInp.dataset.permSearchBound = '1';
        searchInp.addEventListener('input', filterPermissionsMatrixRows);
    }

    syncPermissionsViewModeUI();
    renderPermFocusPanel();
    filterPermissionsMatrixRows();
    syncPermissionMatrixSummary();
}

// ============================================================================
// Navigation / Section Switching
// ============================================================================

export function openSidebarDrawer() {
    const sidebar = document.getElementById('app-sidebar') || document.querySelector('.sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (!sidebar) return;
    sidebar.classList.add('open');
    if (backdrop) backdrop.classList.remove('hidden');
    document.body.classList.add('sidebar-drawer-open');
    const openBtn = document.getElementById('mobile-menu-open');
    if (openBtn) openBtn.setAttribute('aria-expanded', 'true');
}

export function closeSidebarDrawer({ restoreFocus = false } = {}) {
    const sidebar = document.getElementById('app-sidebar') || document.querySelector('.sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (sidebar) sidebar.classList.remove('open');
    if (backdrop) backdrop.classList.add('hidden');
    document.body.classList.remove('sidebar-drawer-open');
    const openBtn = document.getElementById('mobile-menu-open');
    if (openBtn) openBtn.setAttribute('aria-expanded', 'false');
    if (restoreFocus && openBtn && window.innerWidth < 1024) openBtn.focus();
}

export function setSidebarCollapsed(collapsed) {
    const sidebar = document.getElementById('app-sidebar') || document.querySelector('.sidebar');
    const collapseBtn = document.getElementById('sidebar-collapse-btn');
    if (!sidebar) return;
    sidebar.classList.toggle('is-collapsed', !!collapsed);
    if (collapseBtn) {
        collapseBtn.setAttribute('aria-expanded', String(!collapsed));
        collapseBtn.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
        collapseBtn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    }
    try {
        localStorage.setItem('hotelPoSidebarCollapsed', collapsed ? '1' : '0');
    } catch (_) { /* ignore storage errors */ }
}

export function syncSidebarGroupHeadings() {
    document.querySelectorAll('#app-sidebar .sidebar-nav-group').forEach(group => {
        const items = Array.from(group.querySelectorAll(':scope > ul > li'));
        const hasVisible = items.some(li => !li.classList.contains('hidden') && li.style.display !== 'none');
        group.classList.toggle('hidden', !hasVisible);
    });
}

export function showSection(sectionId) {
    document.querySelectorAll('.section-content').forEach(s => s.classList.add('hidden'));
    const section = document.getElementById(sectionId);
    if (section) {
        section.classList.remove('hidden');
        const navEl = document.querySelector(`.sidebar .nav-link[data-section="${sectionId}"]`) || document.querySelector(`.nav-link[data-section="${sectionId}"]`);
        const title = (navEl?.querySelector('.nav-label')?.textContent || navEl?.textContent || 'Dashboard').trim();
        document.getElementById('page-title').textContent = title;
    }
    closeSidebarDrawer();
    syncSidebarGroupHeadings();

    // Sync active highlight across sidebar nav links and mobile bottom dock
    document.querySelectorAll('.sidebar .nav-link[data-section]').forEach(link => {
        const isActive = link.dataset.section === sectionId;
        link.classList.toggle('active', isActive);
        link.setAttribute('aria-current', isActive ? 'page' : 'false');
    });
    let matchedBottomTab = false;
    document.querySelectorAll('#mobile-bottom-nav .mobile-nav-btn[data-section]').forEach(btn => {
        const isMatch = btn.dataset.section === sectionId && !btn.classList.contains('hidden');
        btn.classList.toggle('is-active', isMatch);
        if (isMatch) matchedBottomTab = true;
    });
    const moreBtn = document.getElementById('mobile-bottom-more-btn');
    if (moreBtn) {
        moreBtn.classList.toggle('is-active', !matchedBottomTab);
    }
    if (sectionId === 'dashboard' || sectionId === 'my-requests') {
        renderUnpaidCreditsBanner(state.allRequestsCache);
    }

    // Handle automatic user and department recognition for New Request
    if (sectionId === 'new-request') {
        const reqUserDisplay = document.getElementById('req-user-display');
        const reqDeptDisplay = document.getElementById('req-dept-display');
        const reqDeptHidden = document.getElementById('req-department');
        const overrideContainer = document.getElementById('req-dept-override-container');
        const overrideCheck = document.getElementById('req-dept-override-check');
        const overrideSelect = document.getElementById('req-department-override');
        const selectWrapper = document.getElementById('req-dept-select-wrapper');

        const currentUserEmail = state.auth?.currentUser?.email || 'N/A';
        const userDept = state.userDepartment || 'Other';

        if (reqUserDisplay) reqUserDisplay.textContent = currentUserEmail;
        if (reqDeptDisplay) reqDeptDisplay.textContent = userDept;
        if (reqDeptHidden) reqDeptHidden.value = userDept;

        // Populate override dropdown with active departments
        const activeDepts = getActiveDepartments();
        if (overrideSelect) {
            overrideSelect.innerHTML = activeDepts.map(d => `<option value="${escapeHtml(d)}" ${d === userDept ? 'selected' : ''}>${escapeHtml(d)}</option>`).join('');
        }

        // Auto-select Request Purpose based on user role
        const reqTypePo = document.getElementById('req-type-po');
        const reqTypeReq = document.getElementById('req-type-requisition');
        const isDefaultPo = state.userRole === 'Purchasing' || normalizeRole(state.userRole) === 'Storekeeper' || userDept === 'Store' || userDept === 'Purchasing';
        if (reqTypePo && reqTypeReq) {
            if (isDefaultPo) {
                reqTypePo.checked = true;
                reqTypeReq.checked = false;
            } else {
                reqTypeReq.checked = true;
                reqTypePo.checked = false;
            }
        }
        const addVatCb = document.getElementById('req-add-vat-checkbox');
        const taxInp = document.getElementById('req-tax-rate');
        const discInp = document.getElementById('req-discount');
        const cfgDefaultRate = Number(getHotelSettings().defaultTaxRate) > 0 ? Number(getHotelSettings().defaultTaxRate) : 15;
        if (addVatCb) addVatCb.checked = false;
        if (taxInp) taxInp.value = cfgDefaultRate;
        if (discInp) discInp.value = 0;
        syncReqDateMin();
        syncReqTypeUI(isDefaultPo ? 'Purchase Order' : 'Requisition');

        // Roles with submit_on_behalf_dept can submit/order on behalf of another department
        if (overrideContainer) {
            if (hasPermission(state.userRole, 'submit_on_behalf_dept')) {
                overrideContainer.classList.remove('hidden');
                if (overrideCheck) overrideCheck.checked = false;
                if (selectWrapper) selectWrapper.classList.add('hidden');
            } else {
                overrideContainer.classList.add('hidden');
            }
        }
    }

    if (sectionId === 'approvals') {
        renderApprovals(state.allRequestsCache);
        updateSidebarBadges();
    }

    if (sectionId === 'settings') {
        applyHotelBranding();
        renderDepartmentsList();
        renderPermissionsMatrix();
        renderBackupSectionUI();
    }

    if (sectionId === 'reports') {
        state.reportsUiPage = 1;
        applyReportFilters();
    }

    if (sectionId === 'vendors') {
        state.vendorsUiPage = 1;
        const vSearch = document.getElementById('vendors-search');
        if (vSearch) vSearch.value = '';
        renderVendorsTable(state.vendorsCache);
    }

    if (sectionId === 'services') {
        refreshServiceCategorySelects();
        renderServiceCategoriesList();
        renderServiceCatalogTable(state.serviceCatalogCache);
    }

    // Clear search inputs, reset UI table pages, and re-render
    const invSearch = document.getElementById('inventory-search');
    if (invSearch) invSearch.value = '';
    const myReqSearch = document.getElementById('my-requests-search');
    if (myReqSearch) myReqSearch.value = '';
    const usersSearch = document.getElementById('users-search');
    if (usersSearch) usersSearch.value = '';

    state.inventoryUiPage = 1;
    state.myRequestsUiPage = 1;

    renderInventory(state.inventoryItemsCache);
    renderMyRequests(null, '');
    if (sectionId === 'reports' || !state.reportsRangeLoaded) {
        applyReportFilters();
    }
    if (state.userRole === 'System Administrator') {
        renderUsersTable(state.allUsersCache);
    }
    const clearFilterBtn = document.getElementById('clear-dashboard-filter-btn');
    if (clearFilterBtn) clearFilterBtn.classList.add('hidden');
}

// ============================================================================
// Theme (Dark Mode)
// ============================================================================

export function toggleTheme() {
    const html = document.documentElement;
    if (html.classList.contains('dark')) {
        html.classList.remove('dark');
        localStorage.setItem('theme', 'light');
    } else {
        html.classList.add('dark');
        localStorage.setItem('theme', 'dark');
    }
    renderDashboardCharts(state.allRequestsCache);
    renderBudgets(state.budgetsCache, state.allRequestsCache);
}

export function loadTheme() {
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'dark' || (!savedTheme && window.matchMedia('(prefers-color-scheme: dark)').matches)) {
        document.documentElement.classList.add('dark');
    } else {
        document.documentElement.classList.remove('dark');
    }
}

// ============================================================================
// Modals — Inventory Item
// ============================================================================

export function showItemModal(item = null) {
    const modal = document.getElementById('item-modal');
    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md transition-colors duration-300 overflow-hidden mx-4 max-h-[92vh] flex flex-col">
            <div class="p-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750 rounded-t-xl shrink-0">
                <h3 id="modal-title" class="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                    <i class="fas fa-box-open mr-2 text-hotel-accent"></i> ${item ? 'Edit Inventory Item' : 'Add New Inventory Item'}
                </h3>
                <button id="close-item-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal"><i class="fas fa-times"></i></button>
            </div>
            <div class="p-4 sm:p-5 overflow-y-auto flex-1">
                <form id="item-form">
                    <input type="hidden" id="item-id">
                    <input type="hidden" id="item-prev-stock" value="${item ? (item.stock ?? 0) : 0}">
                    <input type="hidden" id="item-prev-price" value="${item ? (item.price ?? 0) : 0}">
                    <div class="space-y-4">
                        <div>
                            <label for="item-name" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">Item Name</label>
                            <input type="text" id="item-name" class="item-name w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors duration-300 text-sm" placeholder="e.g. White Sugar" required>
                        </div>
                        <div>
                            <label for="item-category" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">Category</label>
                            <select id="item-category" class="w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors duration-300 text-sm">
                                ${INVENTORY_CATEGORIES.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
                            </select>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label for="item-unit" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">Base Unit</label>
                                <select id="item-unit" class="w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors duration-300 text-sm">
                                    ${buildUnitOptionsHtml(item ? (item.unit || 'Each') : 'Pcs')}
                                </select>
                                <input type="text" id="item-unit-custom" class="hidden mt-1.5 w-full p-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-xs" placeholder="Enter custom unit (e.g. Bottle 5L, Scoop)">
                            </div>
                            <div>
                                <label for="item-package-size" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1" title="Number of base units in one box/bag/pack">Units / Pkg</label>
                                <input type="number" min="1" step="1" id="item-package-size" value="1" placeholder="e.g. 25" class="w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors duration-300 text-sm">
                            </div>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label for="item-stock" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">Current Stock</label>
                                <input type="number" step="any" id="item-stock" min="0" class="w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 font-bold transition-colors duration-300 text-sm" required>
                            </div>
                            <div>
                                <label for="item-min" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">Min. Alert Level</label>
                                <input type="number" step="any" id="item-min" min="0" class="w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors duration-300 text-sm" required>
                            </div>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                                <label for="item-price" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">Base Unit Price (${escapeHtml(getHotelSettings().currency)})</label>
                                <input type="number" step="0.01" min="0" id="item-price" class="w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors duration-300 text-sm" required>
                            </div>
                            <div>
                                <label for="item-reorder-qty" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1" title="Default quantity suggested when auto-generating a low-stock restock PO (0 = auto 2x min - stock)">Reorder Qty</label>
                                <input type="number" step="any" min="0" id="item-reorder-qty" value="${item ? (Number(item.reorderQty || 0)) : 0}" placeholder="Auto" class="w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors duration-300 text-sm">
                            </div>
                        </div>
                        <label class="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                            <input type="checkbox" id="item-auto-replenish" class="rounded text-hotel-accent focus:ring-hotel-accent" ${item?.autoReplenish ? 'checked' : ''}>
                            Flag for Auto-Replenishment Draft PO when stock &le; Min. Level
                        </label>
                        <div id="item-adjustment-reason-container" class="${item ? '' : 'hidden'}">
                            <label for="item-adjustment-reason" class="block text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider mb-1">
                                <i class="fas fa-clipboard-check text-amber-500 mr-1"></i> Adjustment Reason / Audit Note
                            </label>
                            <input type="text" id="item-adjustment-reason" placeholder="e.g. Physical stock count discrepancy, Damaged items written off..." class="w-full p-2.5 border border-amber-300 dark:border-amber-600/60 rounded-lg bg-amber-50/40 dark:bg-gray-700 text-gray-800 dark:text-gray-100 transition-colors duration-300 text-sm">
                            <p class="text-[11px] text-gray-500 dark:text-gray-400 mt-1">Increasing or decreasing stock is permanently logged to the Stock Movement Audit Trail.</p>
                            ${item ? `
                                <div class="mt-2.5 p-2 rounded-lg bg-gray-100/70 dark:bg-gray-750 border border-gray-200 dark:border-gray-600 flex items-center justify-between text-xs">
                                    <span class="text-gray-600 dark:text-gray-300 flex items-center">
                                        <i class="fas fa-history text-indigo-500 mr-1.5"></i> Movement History
                                    </span>
                                    <button type="button" class="text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 font-semibold view-item-history-btn" data-id="${escapeHtml(item.id)}">
                                        View Audit Trail ➔
                                    </button>
                                </div>
                            ` : ''}
                        </div>
                    </div>
                    <div class="flex justify-end space-x-3 mt-6 pt-3 border-t border-gray-100 dark:border-gray-700">
                        <button type="button" id="cancel-item-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 text-sm font-medium transition-colors">Cancel</button>
                        <button type="submit" class="px-4 py-2 bg-hotel-primary text-white rounded-lg hover:bg-hotel-secondary text-sm font-semibold transition-colors shadow-sm">Save Item</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    // Close/cancel handlers (form submit is handled by event delegation in app.js)
    document.getElementById('close-item-modal-btn').addEventListener('click', hideItemModal);
    document.getElementById('cancel-item-modal-btn').addEventListener('click', hideItemModal);

    const unitSelect = modal.querySelector('#item-unit');
    const customUnitInput = modal.querySelector('#item-unit-custom');
    const syncCustomUnit = () => {
        if (!unitSelect || !customUnitInput) return;
        const isOther = unitSelect.value === '__other__';
        customUnitInput.classList.toggle('hidden', !isOther);
        customUnitInput.required = isOther;
    };
    if (unitSelect) unitSelect.addEventListener('change', syncCustomUnit);

    const modalTitle = modal.querySelector('#modal-title');
    if (item) {
        const canManageSku = hasPermission(state.userRole, 'manage_inventory');
        const canAdjustStock = hasPermission(state.userRole, 'adjust_inventory_stock');
        if (modalTitle) {
            modalTitle.innerHTML = canManageSku
                ? '<i class="fas fa-edit mr-2 text-hotel-accent"></i> Edit Inventory Item'
                : '<i class="fas fa-balance-scale mr-2 text-hotel-accent"></i> Adjust Store Stock Count';
        }
        modal.querySelector('#item-id').value = item.id;
        modal.querySelector('#item-prev-stock').value = item.stock ?? 0;
        modal.querySelector('#item-prev-price').value = item.price ?? 0;
        modal.querySelector('#item-name').value = item.name;
        modal.querySelector('#item-category').value = item.category;
        modal.querySelector('#item-unit').value = item.unit || 'Each';
        modal.querySelector('#item-package-size').value = item.packageSize || 1;
        if (!canManageSku) {
            ['#item-name', '#item-category', '#item-unit', '#item-unit-custom', '#item-package-size', '#item-min', '#item-price', '#item-reorder-qty', '#item-auto-replenish'].forEach(sel => {
                const field = modal.querySelector(sel);
                if (!field) return;
                field.disabled = true;
                field.classList.add('opacity-70', 'cursor-not-allowed');
            });
        }
        const stockEl = modal.querySelector('#item-stock');
        stockEl.value = item.stock;
        stockEl.readOnly = !canAdjustStock;
        stockEl.classList.toggle('opacity-70', !canAdjustStock);
        stockEl.title = canAdjustStock ? '' : 'Adjust Inventory Stock permission required to change physical stock count';
        modal.querySelector('#item-min').value = item.min;
        modal.querySelector('#item-price').value = item.price || 0;
    } else {
        if (modalTitle) modalTitle.innerHTML = '<i class="fas fa-box-open mr-2 text-hotel-accent"></i> Add New Inventory Item';
        modal.querySelector('#item-id').value = '';
        modal.querySelector('#item-prev-stock').value = 0;
        modal.querySelector('#item-prev-price').value = 0;
        modal.querySelector('#item-unit').value = 'Pcs';
        modal.querySelector('#item-package-size').value = 1;
    }
    syncCustomUnit();
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
}

export function hideItemModal() {
    const modal = document.getElementById('item-modal');
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Modals — Issue Stock / Check Out
// ============================================================================

export function showIssueModal(item) {
    const modal = document.getElementById('issue-modal');
    if (!modal) return;

    const deptOptions = getActiveDepartments().map(d => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md transition-colors duration-300 overflow-hidden mx-4">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <div>
                    <h3 class="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                        <i class="fas fa-dolly mr-2 text-emerald-600"></i> Issue Item / Stock Out
                    </h3>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Record items taken from the store for hotel use.</p>
                </div>
                <button id="close-issue-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <form id="issue-stock-form" class="p-6 space-y-4">
                <input type="hidden" id="issue-item-id" value="${escapeHtml(item.id)}">
                <input type="hidden" id="issue-item-name" value="${escapeHtml(item.name)}">
                <input type="hidden" id="issue-item-category" value="${escapeHtml(item.category || 'General')}">
                <input type="hidden" id="issue-current-stock" value="${Number(item.stock || 0)}">

                <div class="bg-emerald-50 dark:bg-emerald-900/30 p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-800 flex justify-between items-center">
                    <div>
                        <div class="font-bold text-gray-900 dark:text-gray-100">${escapeHtml(item.name)}</div>
                        <div class="text-xs text-gray-500 dark:text-gray-400">Category: ${escapeHtml(item.category)}</div>
                    </div>
                    <div class="text-right">
                        <div class="text-xs font-semibold text-emerald-700 dark:text-emerald-300 uppercase">Available in Store</div>
                        <div class="text-xl font-extrabold text-emerald-800 dark:text-emerald-200">${Number(item.stock || 0)}</div>
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Quantity to Take / Issue *</label>
                    <input type="number" step="any" id="issue-quantity" min="0.01" max="${Number(item.stock || 0)}" value="1" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors" required>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">Must be between 0.01 and ${Number(item.stock || 0)}.</p>
                </div>

                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Destination Department *</label>
                    <select id="issue-department" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors" required>
                        ${deptOptions}
                    </select>
                </div>

                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Issued To / Staff Name *</label>
                    <input type="text" id="issue-recipient" placeholder="e.g. Abebe (Chef), Almaz (Housekeeper)..." class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors" required>
                </div>

                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Room / Event / Reason</label>
                    <input type="text" id="issue-reason" placeholder="e.g. Room 204 linen change, Sunday buffet prep..." class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors">
                </div>

                <div class="flex justify-end space-x-3 pt-4 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-issue-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">Cancel</button>
                    <button type="submit" class="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-md transition-colors shadow">Confirm Issuance</button>
                </div>
            </form>
        </div>
    `;

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-issue-modal-btn').addEventListener('click', hideIssueModal);
    document.getElementById('cancel-issue-modal-btn').addEventListener('click', hideIssueModal);
}

export function hideIssueModal() {
    const modal = document.getElementById('issue-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Modals — Receive Goods / Fill Store (Stock In)
// ============================================================================

export function showReceiveModal(item = null) {
    const modal = document.getElementById('receive-modal');
    if (!modal) return;

    const items = state.inventoryItemsCache || [];
    const itemSelectHtml = item ? `
        <input type="hidden" id="receive-item-id" value="${escapeHtml(item.id)}">
        <input type="hidden" id="receive-item-name" value="${escapeHtml(item.name)}">
        <input type="hidden" id="receive-item-category" value="${escapeHtml(item.category || 'General')}">
        <input type="hidden" id="receive-current-stock" value="${Number(item.stock || 0)}">
        <div class="bg-emerald-50 dark:bg-emerald-900/30 p-3.5 rounded-lg border border-emerald-200 dark:border-emerald-800 flex justify-between items-center">
            <div>
                <div class="font-bold text-gray-900 dark:text-gray-100">${escapeHtml(item.name)}</div>
                <div class="text-xs text-gray-500 dark:text-gray-400">Category: ${escapeHtml(item.category)}</div>
            </div>
            <div class="text-right">
                <div class="text-xs font-semibold text-emerald-700 dark:text-emerald-300 uppercase">Current Stock</div>
                <div class="text-xl font-extrabold text-emerald-800 dark:text-emerald-200">${Number(item.stock || 0)}</div>
            </div>
        </div>
    ` : `
        <div>
            <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Select Item to Stock In</label>
            <select id="receive-item-select" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors" required>
                <option value="">-- Choose item from inventory --</option>
                ${items.map(i => `<option value="${escapeHtml(i.id)}" data-stock="${Number(i.stock || 0)}" data-name="${escapeHtml(i.name)}" data-category="${escapeHtml(i.category)}" data-price="${Number(i.price || 0)}">${escapeHtml(i.name)} (Current: ${Number(i.stock || 0)})</option>`).join('')}
            </select>
        </div>
        <div id="receive-selected-info" class="hidden bg-emerald-50 dark:bg-emerald-900/30 p-3 rounded-lg border border-emerald-200 dark:border-emerald-800 flex justify-between items-center">
            <div>
                <div id="receive-selected-name" class="font-bold text-gray-900 dark:text-gray-100"></div>
                <div id="receive-selected-category" class="text-xs text-gray-500 dark:text-gray-400"></div>
            </div>
            <div class="text-right">
                <div class="text-xs font-semibold text-emerald-700 dark:text-emerald-300 uppercase">Current Stock</div>
                <div id="receive-selected-stock" class="text-xl font-extrabold text-emerald-800 dark:text-emerald-200">0</div>
            </div>
        </div>
        <input type="hidden" id="receive-item-id" value="">
        <input type="hidden" id="receive-item-name" value="">
        <input type="hidden" id="receive-item-category" value="">
        <input type="hidden" id="receive-current-stock" value="0">
    `;

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md transition-colors duration-300 overflow-hidden mx-4">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <div>
                    <h3 class="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                        <i class="fas fa-arrow-circle-down mr-2 text-emerald-600"></i> Receive Goods / Fill Store
                    </h3>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Record incoming vendor deliveries and increase store inventory.</p>
                </div>
                <button id="close-receive-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <form id="receive-stock-form" class="p-6 space-y-4">
                ${itemSelectHtml}

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Quantity Received</label>
                        <input type="number" step="any" id="receive-quantity" min="0.01" placeholder="e.g. 50" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors" required>
                    </div>
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Unit Price (${escapeHtml(getHotelSettings().currency)})</label>
                        <input type="number" step="0.01" min="0" id="receive-price" value="${item ? (item.price || '') : ''}" placeholder="e.g. 250" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors">
                    </div>
                </div>

                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Supplier / Vendor Name</label>
                    <input type="text" id="receive-supplier" placeholder="e.g. BGI Ethiopia, Ambassel, Local Market..." class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors" required>
                </div>

                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Delivery Note / Invoice / PO #</label>
                    <input type="text" id="receive-invoice" placeholder="e.g. INV-2024-889, DN-104..." class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors">
                </div>

                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Notes / Storage Location</label>
                    <input type="text" id="receive-notes" placeholder="e.g. Main Dry Store Shelf 4, Cold Room..." class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors">
                </div>

                <div class="flex justify-end space-x-3 pt-4 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-receive-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">Cancel</button>
                    <button type="submit" class="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium rounded-md transition-colors shadow">Confirm Stock In</button>
                </div>
            </form>
        </div>
    `;

    // Hook up dropdown selection if no pre-selected item
    const select = document.getElementById('receive-item-select');
    if (select) {
        select.addEventListener('change', () => {
            const opt = select.options[select.selectedIndex];
            const infoBox = document.getElementById('receive-selected-info');
            if (select.value && opt) {
                document.getElementById('receive-item-id').value = select.value;
                document.getElementById('receive-item-name').value = opt.dataset.name;
                document.getElementById('receive-item-category').value = opt.dataset.category;
                document.getElementById('receive-current-stock').value = opt.dataset.stock;
                document.getElementById('receive-selected-name').textContent = opt.dataset.name;
                document.getElementById('receive-selected-category').textContent = `Category: ${opt.dataset.category}`;
                document.getElementById('receive-selected-stock').textContent = opt.dataset.stock;
                const priceInput = document.getElementById('receive-price');
                if (priceInput && (!priceInput.value || priceInput.value == '0')) {
                    priceInput.value = opt.dataset.price;
                }
                if (infoBox) infoBox.classList.remove('hidden');
            } else {
                if (infoBox) infoBox.classList.add('hidden');
            }
        });
    }

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-receive-modal-btn').addEventListener('click', hideReceiveModal);
    document.getElementById('cancel-receive-modal-btn').addEventListener('click', hideReceiveModal);
}

export function hideReceiveModal() {
    const modal = document.getElementById('receive-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// ============================================================================
// Modals — Flow A: Issue Requisition (Stock Decreases)
// ============================================================================

/**
 * Matches an inventory item by ID, exact normalized name, or optional fuzzy substring fallback.
 */
export function findInventoryItem(reqItem, { exactOnly = false } = {}) {
    if (!reqItem) return null;
    const cache = state.inventoryItemsCache || [];
    if (reqItem.itemId || reqItem.id) {
        const byId = cache.find(i => i.id === (reqItem.itemId || reqItem.id));
        if (byId) return byId;
    }
    const norm = (str) => (str || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const target = norm(reqItem.name);
    if (!target) return null;
    const exact = cache.find(i => norm(i.name) === target);
    if (exact || exactOnly) return exact || null;
    return cache.find(i => {
        const iname = norm(i.name);
        return iname.includes(target) || target.includes(iname);
    }) || null;
}

/**
 * Returns total unissued base quantity currently reserved by open Store Requisitions (Pending / Approved / Partially Issued)
 * visible in cache for an inventory item.
 */
export function getOpenReservedRequisitionQty(invItem, excludeReqId = null) {
    if (!invItem) return 0;
    const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const targetName = norm(invItem.name);
    let totalReserved = 0;
    for (const r of (state.allRequestsCache || [])) {
        if (!r || r.id === excludeReqId || isExternalOrder(r)) continue;
        if (!['Pending', 'Approved', 'Partially Issued'].includes(r.status)) continue;
        for (const it of (r.items || [])) {
            const matchedById = it.itemId && invItem.id && it.itemId === invItem.id;
            const matchedByName = targetName && norm(it.name) === targetName;
            if (!matchedById && !matchedByName) continue;
            const rem = Math.max(0, roundQty(Number(it.quantity || 0) - Number(it.issuedQuantity || 0)));
            const factor = Number(it.conversionFactor) || getUnitConversionFactor(it.unit || invItem.unit, invItem.unit, invItem.packageSize);
            totalReserved = roundQty(totalReserved + (rem * factor));
        }
    }
    return totalReserved;
}

export function showIssueRequisitionModal(req) {
    const modal = document.getElementById('issue-requisition-modal');
    if (!modal) return;

    const isPO = isPurchaseRequest(req);
    let totalIssuableAcrossAll = 0;

    const itemsRowsHtml = (req.items || []).map((item, idx) => {
        const invItem = findInventoryItem(item);
        const currentStock = invItem ? Number(invItem.stock || 0) : 0;
        const requestedQty = isPO ? Number(item.receivedQuantity || 0) : Number(item.quantity || 0);
        const issuedQty = Number(item.issuedQuantity || 0);
        const remainingQty = Math.max(0, roundQty(requestedQty - issuedQty));

        // Conversion factor from requested unit to base inventory unit
        const conversionFactor = Number(item.conversionFactor) || (invItem ? getUnitConversionFactor(item.unit, invItem.unit, invItem.packageSize) : 1);
        const rawAvailable = conversionFactor > 0 ? (currentStock / conversionFactor) : currentStock;
        const availableInRequestedUnit = rawAvailable >= 1
            ? Math.floor(rawAvailable)
            : (rawAvailable > 0 ? Number(rawAvailable.toFixed(2)) : 0);

        let maxIssuable = 0;
        let isOutOfStock = false;
        let isAlreadyFulfilled = false;

        if (remainingQty <= 0) {
            isAlreadyFulfilled = true;
        } else if (currentStock <= 0) {
            isOutOfStock = true;
        } else {
            maxIssuable = Math.min(remainingQty, availableInRequestedUnit);
            totalIssuableAcrossAll += maxIssuable;
        }

        const defaultIssue = maxIssuable > 0 ? maxIssuable : 0;
        const isStockLow = availableInRequestedUnit < remainingQty;
        const safeUnit = escapeHtml(item.unit || 'Units');
        const safeBaseUnit = escapeHtml(invItem?.unit || item.baseUnit || 'units');
        const packageHint = conversionFactor !== 1 ? `<div class="text-[10px] text-blue-600 dark:text-blue-400 font-medium">1 ${safeUnit} = ${conversionFactor} ${safeBaseUnit}</div>` : '';

        // Status badge
        let stockBadge = '';
        if (!invItem) {
            stockBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"><i class="fas fa-exclamation-triangle mr-1"></i> Not in catalog</span>`;
        } else if (isOutOfStock) {
            stockBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300"><i class="fas fa-times-circle mr-1"></i> Out of Stock (0 ${escapeHtml(invItem.unit || '')})</span>`;
        } else {
            stockBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${isStockLow ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'}">
                ${currentStock} ${escapeHtml(invItem.unit || 'in store')}
            </span>`;
        }

        // Input control
        let inputHtml = '';
        if (isAlreadyFulfilled) {
            inputHtml = `
                <div class="text-xs font-semibold text-emerald-600 dark:text-emerald-400 flex items-center justify-end">
                    <i class="fas fa-check-double mr-1"></i> ${isPO && Number(item.receivedQuantity || 0) <= 0 ? 'Awaiting Delivery' : 'Fulfilled'}
                </div>
                <input type="hidden" class="issue-qty-input" data-index="${idx}" data-max="0" value="0">
            `;
        } else if (isOutOfStock || !invItem || maxIssuable <= 0) {
            inputHtml = `
                <div class="flex flex-col items-end">
                    <input type="number"
                        class="issue-qty-input w-24 p-1.5 text-sm font-bold border border-gray-200 dark:border-gray-700 rounded-md bg-gray-100 dark:bg-gray-800 text-gray-400 dark:text-gray-500 text-center cursor-not-allowed"
                        data-index="${idx}"
                        data-max="0"
                        min="0"
                        value="0"
                        disabled>
                    <span class="text-[10px] text-red-500 font-medium mt-0.5"><i class="fas fa-ban mr-0.5"></i> 0 available</span>
                </div>
            `;
        } else {
            inputHtml = `
                <div class="flex flex-col items-end">
                    <input type="number"
                        step="any"
                        class="issue-qty-input w-24 p-1.5 text-sm font-bold border-2 border-blue-400 dark:border-blue-500 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-center focus:ring-2 focus:ring-blue-500 focus:outline-none shadow-sm"
                        data-index="${idx}"
                        data-max="${maxIssuable}"
                        min="0"
                        max="${maxIssuable}"
                        value="${defaultIssue}">
                    <span class="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">Max: ${maxIssuable} ${escapeHtml(item.unit || '')}</span>
                </div>
            `;
        }

        return `
            <tr class="border-b border-gray-150 dark:border-gray-700/60 hover:bg-gray-50/50 dark:hover:bg-gray-755">
                <td class="py-3 px-3">
                    <div class="font-medium text-gray-900 dark:text-gray-100">${escapeHtml(item.name)}</div>
                    <div class="text-xs text-gray-500 dark:text-gray-400">${safeUnit}${isPO && item.supplier ? ` • ${escapeHtml(item.supplier)}` : ''}</div>
                    ${packageHint}
                </td>
                <td class="py-3 px-3 text-center font-semibold text-gray-700 dark:text-gray-300">
                    ${requestedQty}
                    ${conversionFactor !== 1 ? `<div class="text-[10px] text-gray-400">(${roundQty(requestedQty * conversionFactor)} ${safeBaseUnit})</div>` : ''}
                </td>
                <td class="py-3 px-3 text-center text-xs text-gray-500 dark:text-gray-400">
                    ${issuedQty}
                </td>
                <td class="py-3 px-3 text-center font-bold text-amber-600 dark:text-amber-400">
                    ${remainingQty}
                </td>
                <td class="py-3 px-3 text-center">
                    ${stockBadge}
                    ${conversionFactor !== 1 && currentStock > 0 ? `<div class="text-[10px] text-gray-500 mt-0.5">(${availableInRequestedUnit} ${safeUnit} issuable)</div>` : ''}
                </td>
                <td class="py-3 px-3 text-right">
                    ${inputHtml}
                </td>
            </tr>
        `;
    }).join('');

    const noStockAlertHtml = totalIssuableAcrossAll <= 0 ? `
        <div class="p-3.5 bg-amber-50 dark:bg-amber-950/40 rounded-lg border-2 border-amber-300 dark:border-amber-700 text-xs text-amber-900 dark:text-amber-200 flex items-start space-x-2.5">
            <i class="fas fa-exclamation-triangle text-amber-600 dark:text-amber-400 text-base mt-0.5 shrink-0"></i>
            <div class="flex-1">
                <p class="font-bold text-sm text-amber-800 dark:text-amber-300">Cannot Issue Items: Store Stock Is 0</p>
                <p class="mt-0.5">All requested items on this ${isPO ? 'purchase order' : 'requisition'} currently have <strong>0 available store stock</strong> or were already issued.</p>
                <p class="mt-1 text-[11px] text-amber-700 dark:text-amber-400">
                    <strong>Next Steps:</strong> Receive goods or use <strong>Auto-Baseline Opening Stock</strong> in Inventory Reconciliation.
                </p>
            </div>
        </div>
    ` : '';

    const submitBtnHtml = totalIssuableAcrossAll <= 0 ? `
        <button type="button" id="issue-req-goto-inventory-btn" class="px-4 py-2 border border-blue-500 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 text-sm font-semibold rounded-md transition-colors mr-2">
            <i class="fas fa-boxes mr-1.5"></i> Go to Inventory / Restock
        </button>
        <button type="submit" disabled class="px-5 py-2 bg-gray-400 dark:bg-gray-600 cursor-not-allowed text-white text-sm font-semibold rounded-md shadow flex items-center">
            <i class="fas fa-ban mr-1.5"></i> Cannot Issue (0 Stock)
        </button>
    ` : `
        <button type="submit" class="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-md transition-colors shadow flex items-center">
            <i class="fas fa-hand-holding-box mr-1.5"></i> ${isPO ? `Hand Over to ${escapeHtml(req.department || 'Department')}` : 'Confirm Stock Issue'}
        </button>
    `;

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-2xl transition-colors duration-300 overflow-hidden mx-4 max-h-[90vh] flex flex-col">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <div>
                    <h3 class="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                        <i class="fas fa-hand-holding-box mr-2 text-blue-600"></i> ${isPO ? `Hand Over Received PO Items to ${escapeHtml(req.department || 'Department')}` : 'Issue Requisition to Department'}
                    </h3>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">${isPO ? 'Finish on the same request — issues delivered PO goods directly to the requesting department.' : 'Dispense approved stock from store to department. Store stock will decrease.'}</p>
                </div>
                <button id="close-issue-requisition-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <form id="issue-requisition-form" class="p-6 space-y-4 overflow-y-auto flex-1">
                <input type="hidden" id="issue-req-id" value="${escapeHtml(req.id)}">

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-blue-50/60 dark:bg-blue-950/20 p-3.5 rounded-lg border border-blue-200/60 dark:border-blue-900/40 text-xs">
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">${isPO ? 'PO Reference:' : 'Requisition #:'}</span>
                        <span class="font-bold text-gray-800 dark:text-gray-200">#${escapeHtml(req.id.substring(0, 8))}</span>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Department:</span>
                        <span class="font-bold text-gray-800 dark:text-gray-200">${escapeHtml(req.department)}</span>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Requested By:</span>
                        <span class="font-bold text-gray-800 dark:text-gray-200 truncate block" title="${escapeHtml(req.createdByEmail || '')}">${escapeHtml(req.createdByEmail || 'N/A')}</span>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Priority:</span>
                        <span class="font-bold text-gray-800 dark:text-gray-200">${escapeHtml(req.priority)}</span>
                    </div>
                </div>

                ${noStockAlertHtml}

                <div>
                    <div class="flex justify-between items-center mb-2">
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300">
                            ${isPO ? 'Delivered PO Items & Quantities to Hand Over' : 'Requested Items & Quantities to Issue'}
                        </label>
                        ${totalIssuableAcrossAll > 0 ? `
                        <button type="button" id="issue-req-fill-max-btn" class="text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400 font-semibold underline">
                            Issue All Available
                        </button>
                        ` : ''}
                    </div>
                    <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                        <table class="min-w-full text-sm">
                            <thead class="bg-gray-50 dark:bg-gray-750 text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider border-b border-gray-200 dark:border-gray-700">
                                <tr>
                                    <th class="py-2 px-3 text-left">Item</th>
                                    <th class="py-2 px-3 text-center">${isPO ? 'Received' : 'Requested'}</th>
                                    <th class="py-2 px-3 text-center">Issued</th>
                                    <th class="py-2 px-3 text-center">Remaining</th>
                                    <th class="py-2 px-3 text-center">In Store</th>
                                    <th class="py-2 px-3 text-right">Issue Now</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-gray-150 dark:divide-gray-700/60 bg-white dark:bg-gray-800">
                                ${itemsRowsHtml}
                            </tbody>
                        </table>
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Issued To (Staff Member Name) *
                        </label>
                        <input type="text" id="issue-req-recipient" value="${isPO ? escapeHtml(req.createdByEmail || req.department || '') : ''}" placeholder="e.g. Abebe (Sous Chef), Kitchen staff" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-blue-500 focus:border-blue-500 transition-colors" required>
                    </div>
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Issue Notes / Delivery Location
                        </label>
                        <input type="text" id="issue-req-notes" placeholder="e.g. Delivered directly to pastry pantry" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-blue-500 focus:border-blue-500 transition-colors">
                    </div>
                </div>

                <div class="p-3 bg-amber-50 dark:bg-amber-950/30 rounded-lg border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-start space-x-2">
                    <i class="fas fa-info-circle mt-0.5"></i>
                    <div>
                        <strong>Storekeeper Action:</strong> Confirming issuance decrements inventory store levels and logs an immutable Stock Movement audit entry. If quantities remain unfulfilled, the requisition stays open as <em>Partially Issued</em>.
                    </div>
                </div>

                <div class="flex justify-end space-x-3 pt-4 border-t border-gray-200 dark:border-gray-700 items-center">
                    <button type="button" id="cancel-issue-requisition-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">Cancel</button>
                    ${submitBtnHtml}
                </div>
            </form>
        </div>
    `;

    // Hook up Fill Max button
    const fillMaxBtn = document.getElementById('issue-req-fill-max-btn');
    if (fillMaxBtn) {
        fillMaxBtn.addEventListener('click', () => {
            modal.querySelectorAll('.issue-qty-input:not([disabled])').forEach(input => {
                const max = parseFloat(input.dataset.max) || 0;
                if (max > 0) {
                    input.value = max;
                }
            });
        });
    }

    // Hook up Go to Inventory button if present
    const gotoInvBtn = document.getElementById('issue-req-goto-inventory-btn');
    if (gotoInvBtn) {
        gotoInvBtn.addEventListener('click', () => {
            hideIssueRequisitionModal();
            showSection('inventory');
        });
    }

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-issue-requisition-modal-btn').addEventListener('click', hideIssueRequisitionModal);
    document.getElementById('cancel-issue-requisition-modal-btn').addEventListener('click', hideIssueRequisitionModal);
}

export function hideIssueRequisitionModal() {
    const modal = document.getElementById('issue-requisition-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Modals — Flow B: Mark PO as Ordered (Purchasing Action — NO stock edit)
// ============================================================================

export function showOrderPOModal(req) {
    const modal = document.getElementById('order-po-modal');
    if (!modal) return;

    const cfg = getHotelSettings();
    const curr = escapeHtml(cfg.currency);
    const items = req.items || [];
    const origEstimateTotal = Number(req.estimatedTotalCost ?? req.totalCost ?? 0);
    const approvedCeiling = Number(req.totalCost || 0);
    const currentTaxRate = Number(req.taxRate || 0);
    const currentDiscount = Number(req.discountAmount || 0);
    const hasUnquotedPending = !req.amendmentApprovedAt && items.some(it => Boolean(it.priceUnknown));

    const activeVendors = (state.vendorsCache || []).filter(v => (v.status || 'Active') !== 'Inactive');
    const vendorOptionsHtml = activeVendors.map(v => {
        const selected = (req.vendorId && req.vendorId === v.id) || (req.supplier && req.supplier.toLowerCase() === (v.name || '').toLowerCase()) ? 'selected' : '';
        return `<option value="${escapeHtml(v.id)}" data-name="${escapeHtml(v.name)}" data-tin="${escapeHtml(v.tinNumber || '')}" data-terms="${escapeHtml(normalizePaymentTerm(v.paymentTerms))}" ${selected}>${escapeHtml(v.name)}${v.category ? ` (${escapeHtml(v.category)})` : ''}</option>`;
    }).join('');
    const termsOptionsHtml = buildPaymentTermsOptions(req.paymentTerms);

    const itemsRowsHtml = items.map((item, idx) => {
        const approvedQty = Number(item.quantity || 0);
        const origUnit = String(item.originalUnit || item.unit || 'Each').trim() || 'Each';
        const curUnit = String(item.unit || origUnit).trim() || origUnit;
        const baseUnit = String(item.baseUnit || origUnit).trim() || origUnit;
        const invItem = findInventoryItem(item);
        const approvedBaseFactor = getEffectiveApprovedBaselineFactor(item, req);
        const initialFactor = curUnit.toLowerCase() === baseUnit.toLowerCase()
            ? 1
            : (Number(item.conversionFactor) > 0 ? Number(item.conversionFactor) : (invItem ? getUnitConversionFactor(curUnit, baseUnit, invItem.packageSize) : (DEFAULT_UNIT_MULTIPLIERS[curUnit] || 1)));
        const isCustomUnit = Boolean(curUnit && !UNITS.includes(curUnit));
        const showFactor = curUnit.toLowerCase() !== baseUnit.toLowerCase();
        const qtyStep = Number.isInteger(approvedQty) ? '1' : '0.001';
        const isUnknownEst = Boolean(item.priceUnknown || item.wasPriceUnknown) && (item.estimatedPrice === null || item.estimatedPrice === undefined);
        const estPrice = Number(item.estimatedPrice ?? item.price ?? 0);
        const curPrice = Number(item.price || 0);
        const lineTotal = roundQty(approvedQty * curPrice, 2);
        const itemVendorId = (item.vendorId || '').trim();
        const itemSupplier = (item.supplier || '').trim();
        const matchedVendor = activeVendors.find(v =>
            (itemVendorId && v.id === itemVendorId) ||
            (itemSupplier && (v.name || '').trim().toLowerCase() === itemSupplier.toLowerCase())
        );
        const isCustomVendor = Boolean(itemSupplier && !matchedVendor && itemSupplier.toLowerCase() !== (req.supplier || '').trim().toLowerCase());
        const itemVendorOpts = [
            `<option value="">-- Same as Default Vendor --</option>`,
            ...activeVendors.map(v => {
                const sel = matchedVendor && matchedVendor.id === v.id ? 'selected' : '';
                return `<option value="${escapeHtml(v.id)}" data-name="${escapeHtml(v.name)}" ${sel}>${escapeHtml(v.name)}</option>`;
            }),
            `<option value="__custom__" ${isCustomVendor ? 'selected' : ''}>+ Enter Custom Vendor...</option>`
        ].join('');

        const initialFactorUnit = String(item.factorUnit || baseUnit).trim() || baseUnit;
        const initialFactorVal = Number(item.factorValue) > 0 ? Number(item.factorValue) : initialFactor;
        const isCustomFactorUnit = Boolean(initialFactorUnit && !UNITS.includes(initialFactorUnit));
        const isInitiallyBought = !item.notPurchased;
        return `
            <tr class="order-po-item-row border-b border-gray-150 dark:border-gray-700/60 align-top transition-opacity ${isInitiallyBought ? '' : 'opacity-60 bg-gray-50 dark:bg-gray-800/50'}" data-index="${idx}">
                <td class="po-cell-buy py-2 px-1.5 text-center align-top">
                    <input type="checkbox"
                        class="order-po-bought-cb mt-1 h-5 w-5 sm:h-4 sm:w-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
                        data-index="${idx}"
                        aria-label="Mark ${escapeHtml(item.name)} as bought"
                        title="Uncheck if not bought (no need to set price to 0)"
                        ${isInitiallyBought ? 'checked' : ''}>
                </td>
                <td class="po-cell-item py-2 px-2">
                    <div class="font-semibold sm:font-medium text-sm sm:text-xs text-gray-900 dark:text-gray-100">
                        <span class="order-po-item-name ${isInitiallyBought ? '' : 'line-through text-gray-500 dark:text-gray-400'}">${escapeHtml(item.name)}</span>
                        <span class="order-po-not-bought-badge ${isInitiallyBought ? 'hidden' : ''} ml-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200 text-[9px] font-bold uppercase align-middle">Not Bought</span>
                    </div>
                    <div class="text-[11px] text-gray-500 dark:text-gray-400">Approved: ${approvedQty} ${escapeHtml(formatUnitLabel(origUnit))}</div>
                </td>
                <td class="po-cell-qty py-2 px-2 text-right whitespace-nowrap" data-label="Order Qty &amp; Purchase Unit">
                    <div class="order-po-qty-pair flex items-center justify-end gap-1">
                        <input type="number" step="any" data-step-hint="${qtyStep}" min="0"
                            class="order-po-qty-input w-16 p-1.5 text-xs font-semibold text-right border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-purple-500 focus:border-purple-500 disabled:opacity-50"
                            data-index="${idx}" data-approved="${approvedQty}" data-prev-qty="${approvedQty}" data-approved-unit="${escapeHtml(origUnit)}" data-base-unit="${escapeHtml(baseUnit)}" data-approved-factor="${approvedBaseFactor}" data-pkg-size="${Number(invItem?.packageSize || 1)}" data-name="${escapeHtml(item.name)}" data-unit="${escapeHtml(curUnit)}" value="${isInitiallyBought ? approvedQty : 0}" ${isInitiallyBought ? '' : 'disabled'}>
                        <select class="order-po-unit-select w-24 p-1.5 text-[11px] border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 disabled:opacity-50" data-index="${idx}" title="Switch purchase unit (e.g. Box, Pcs, Carton)" ${isInitiallyBought ? '' : 'disabled'}>
                            ${buildUnitOptionsHtml(curUnit)}
                        </select>
                    </div>
                    <input type="text" class="order-po-unit-custom ${isCustomUnit && isInitiallyBought ? '' : 'hidden'} mt-1 w-full p-1 text-[11px] border border-purple-300 dark:border-purple-700 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100" data-index="${idx}" value="${isCustomUnit ? escapeHtml(curUnit) : ''}" placeholder="Custom unit..." ${isInitiallyBought ? '' : 'disabled'}>
                    <div class="order-po-factor-wrap ${showFactor && isInitiallyBought ? '' : 'hidden'} mt-1 flex flex-wrap items-center justify-end gap-1 text-[10px] text-purple-800 dark:text-purple-200" data-index="${idx}">
                        <span>1 <strong class="order-po-unit-lbl">${escapeHtml(curUnit)}</strong> =</span>
                        <input type="number" step="any" min="0.001" class="order-po-factor-input w-14 p-0.5 text-[11px] text-right font-semibold border border-purple-300 dark:border-purple-700 rounded bg-white dark:bg-gray-800 text-gray-900 dark:text-white" data-index="${idx}" value="${initialFactorVal}" title="Amount per 1 purchased unit" ${isInitiallyBought ? '' : 'disabled'}>
                        <select class="order-po-factor-unit-select w-20 p-0.5 text-[10px] font-semibold border border-purple-300 dark:border-purple-700 rounded bg-white dark:bg-gray-800 text-gray-900 dark:text-white" data-index="${idx}" title="Choose measurement unit (e.g. Kg, Gram, Liter, ml, Pcs, Box)" ${isInitiallyBought ? '' : 'disabled'}>
                            ${buildUnitOptionsHtml(initialFactorUnit)}
                        </select>
                    </div>
                    <input type="text" class="order-po-factor-unit-custom ${isCustomFactorUnit && showFactor && isInitiallyBought ? '' : 'hidden'} mt-1 w-full p-1 text-[10px] border border-purple-300 dark:border-purple-700 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100" data-index="${idx}" value="${isCustomFactorUnit ? escapeHtml(initialFactorUnit) : ''}" placeholder="Custom measure unit..." ${isInitiallyBought ? '' : 'disabled'}>
                    <div class="order-po-qty-delta text-[10px] mt-0.5" data-index="${idx}"></div>
                </td>
                <td class="po-cell-est py-2 px-2 text-right text-xs text-gray-500 dark:text-gray-400 whitespace-nowrap" data-label="Est. Unit Price">
                    <span>${isUnknownEst
                        ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 text-[10px] font-bold">Unknown</span>'
                        : `${money(estPrice)}<span class="text-[10px] text-gray-400 sm:block">/${escapeHtml(origUnit)}</span>`}</span>
                </td>
                <td class="po-cell-vendor py-2 px-2 min-w-[140px]" data-label="Vendor / Supplier">
                    <select class="order-po-item-vendor-select w-full p-1 text-[11px] border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 disabled:opacity-50" data-index="${idx}" ${isInitiallyBought ? '' : 'disabled'}>
                        ${itemVendorOpts}
                    </select>
                    <input type="text"
                        class="order-po-item-custom-vendor ${isCustomVendor && isInitiallyBought ? '' : 'hidden'} w-full mt-1 p-1 text-[11px] border border-purple-300 dark:border-purple-700 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100"
                        data-index="${idx}"
                        value="${isCustomVendor ? escapeHtml(itemSupplier) : ''}"
                        placeholder="Vendor name for item..." ${isInitiallyBought ? '' : 'disabled'}>
                </td>
                <td class="po-cell-price py-2 px-2 text-right" data-label="Vendor Price (${curr})">
                    <input type="number" step="0.01" min="0"
                        class="order-po-price-input w-24 p-1.5 text-xs font-semibold text-right border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-900 dark:text-white focus:ring-purple-500 focus:border-purple-500 disabled:opacity-50"
                        data-index="${idx}" data-qty="${approvedQty}" data-est="${estPrice}" data-prev="${curPrice}" data-unknown="${item.priceUnknown ? '1' : '0'}" value="${curPrice.toFixed(2)}" ${isInitiallyBought ? '' : 'disabled'}>
                    <div class="order-po-price-unit-hint text-[9px] text-gray-400 mt-0.5" data-index="${idx}">per ${escapeHtml(curUnit)}</div>
                </td>
                <td class="po-cell-total py-2 px-2 text-right text-xs font-bold text-gray-800 dark:text-gray-200 whitespace-nowrap" data-label="Line Total">
                    <span class="order-po-line-total" data-index="${idx}">${money(isInitiallyBought ? lineTotal : 0)}</span>
                    <div class="order-po-line-delta text-[10px]" data-index="${idx}"></div>
                </td>
            </tr>
        `;
    }).join('');

    const d = new Date();
    d.setDate(d.getDate() + 3);
    const defaultDateStr = d.toISOString().split('T')[0];

    modal.innerHTML = `
        <div class="order-po-shell bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-3xl transition-colors duration-300 overflow-hidden sm:mx-4 max-h-[92vh] flex flex-col">
            <div class="p-4 sm:p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-start gap-3 bg-gray-50 dark:bg-gray-750 shrink-0">
                <div class="min-w-0">
                    <h3 class="text-base sm:text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                        <i class="fas fa-shopping-cart mr-2 text-purple-600 shrink-0"></i><span class="truncate">Place Order / Assign Vendors</span>
                    </h3>
                    <p class="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 mt-0.5">Uncheck any item not bought. Assign one or multiple vendors and enter actual supplier prices.</p>
                </div>
                <button type="button" id="close-order-po-modal-btn" class="p-2 -mr-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg" aria-label="Close modal">
                    <i class="fas fa-times text-lg"></i>
                </button>
            </div>
            <form id="order-po-form" class="flex flex-col flex-1 min-h-0 overflow-hidden">
                <div class="order-po-scroll-body p-4 sm:p-6 space-y-3.5 overflow-y-auto flex-1">
                <input type="hidden" id="order-po-id" value="${escapeHtml(req.id)}">
                <input type="hidden" id="order-po-vendor-id" value="${escapeHtml(req.vendorId || '')}">

                ${activeVendors.length > 0 ? `
                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                        Primary / Default Vendor (Applies to unassigned items)
                    </label>
                    <div class="flex flex-col sm:flex-row gap-2">
                        <select id="order-po-vendor-select" class="flex-1 min-w-0 p-2.5 text-sm border border-purple-300 dark:border-purple-700 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-purple-500 focus:border-purple-500">
                            <option value="">-- Choose from Vendor Directory or enter below --</option>
                            ${vendorOptionsHtml}
                        </select>
                        <button type="button" id="apply-header-vendor-all-btn" class="px-3 py-2.5 text-xs font-semibold bg-purple-100 hover:bg-purple-200 dark:bg-purple-900/50 text-purple-800 dark:text-purple-200 rounded-md border border-purple-300 dark:border-purple-700 whitespace-nowrap" title="Reset all item rows to use the default vendor">
                            Apply to All
                        </button>
                    </div>
                </div>
                ` : ''}

                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                        Default Supplier / Vendor Name *
                    </label>
                    <input type="text" id="order-po-supplier" placeholder="e.g. Bole Wholesale Food Trading PLC (or assign per item below)" value="${escapeHtml(req.supplier || '')}" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-purple-500 focus:border-purple-500 transition-colors" required>
                </div>

                <div class="bg-purple-50/50 dark:bg-purple-950/20 p-2.5 sm:p-3 rounded-lg border border-purple-200/70 dark:border-purple-900/40 space-y-2.5">
                    <div class="flex flex-wrap justify-between items-center gap-2 text-xs">
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="font-bold text-gray-800 dark:text-gray-200">${escapeHtml(getDisplayRequestRef(req))} — ${escapeHtml(req.department || 'Hotel')}</span>
                            <span id="order-po-selection-summary" class="text-[11px] text-gray-500 dark:text-gray-400"></span>
                        </div>
                        <span class="text-gray-600 dark:text-gray-300">Orig. Est.: <strong>${hasUnquotedPending && origEstimateTotal <= 0 ? 'Quote TBD' : money(origEstimateTotal)}</strong>${req.amendmentApprovedAt ? ` &nbsp;|&nbsp; Approved Quote: <strong>${money(approvedCeiling)}</strong>` : ''}</span>
                    </div>
                    <div class="order-po-items-wrap overflow-x-auto rounded border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800">
                        <table class="order-po-items-table min-w-full text-xs">
                            <thead class="bg-gray-50 dark:bg-gray-750 text-[11px] uppercase text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
                                <tr>
                                    <th class="py-2 px-1.5 text-center w-12" title="Check items bought; uncheck items not bought">
                                        <label class="inline-flex flex-col items-center gap-0.5 cursor-pointer select-none">
                                            <input type="checkbox" id="order-po-toggle-all-bought" class="rounded text-purple-600 focus:ring-purple-500" ${items.some(it => !it.notPurchased) ? 'checked' : ''} title="Check or uncheck all items">
                                            <span class="text-[9px] leading-none">Buy</span>
                                        </label>
                                    </th>
                                    <th class="py-2 px-2 text-left">Item</th>
                                    <th class="py-2 px-2 text-right">Order Qty</th>
                                    <th class="py-2 px-2 text-right">Est.</th>
                                    <th class="py-2 px-2 text-left">Vendor / Supplier</th>
                                    <th class="py-2 px-2 text-right">Vendor Price (${curr})</th>
                                    <th class="py-2 px-2 text-right">Line Total</th>
                                </tr>
                            </thead>
                            <tbody>${itemsRowsHtml}</tbody>
                        </table>
                    </div>
                    <div id="order-po-vendor-summary" class="text-[11px] text-purple-900 dark:text-purple-200 flex flex-wrap gap-1.5 items-center"></div>
                    <div class="grid grid-cols-1 sm:grid-cols-5 gap-2.5 items-start text-xs pt-1">
                        <div>
                            <label class="block text-[10px] font-semibold uppercase text-gray-500 dark:text-gray-400 mb-0.5">Discount (${curr})</label>
                            <input type="number" step="0.01" min="0" id="order-po-discount" value="${currentDiscount.toFixed(2)}" class="w-full p-2 sm:p-1.5 text-right border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 font-semibold">
                        </div>
                        <div>
                            <label class="block text-[10px] font-semibold uppercase text-gray-500 dark:text-gray-400 mb-0.5">${escapeHtml(cfg.taxLabel || 'VAT')} (%)</label>
                            <input type="number" step="0.1" min="0" max="100" id="order-po-tax-rate" value="${currentTaxRate}" class="w-full p-2 sm:p-1.5 text-right border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 font-semibold">
                            <label class="inline-flex items-center gap-1.5 mt-1 text-[11px] sm:text-[10px] text-gray-600 dark:text-gray-300 cursor-pointer select-none">
                                <input type="checkbox" id="order-po-tax-included" class="rounded text-purple-600" ${req.taxIncluded ? 'checked' : ''}>
                                <span>Prices include VAT</span>
                            </label>
                        </div>
                        <div>
                            <label for="order-po-wht-rate" class="block text-[10px] font-semibold uppercase text-gray-500 dark:text-gray-400 mb-0.5" title="Withholding Tax % deducted on pre-VAT base">WHT (%)</label>
                            <input type="number" step="0.1" min="0" max="100" id="order-po-wht-rate" value="${Number(req.whtRate ?? cfg.defaultWhtRate ?? 0)}" class="w-full p-2 sm:p-1.5 text-right border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 font-semibold">
                            <div id="order-po-wht-preview" class="text-[10px] text-teal-700 dark:text-teal-300 mt-0.5 text-right font-semibold"></div>
                        </div>
                        <div class="sm:col-span-2 text-right bg-white/80 dark:bg-gray-800/70 sm:bg-transparent p-2.5 sm:p-0 rounded-lg border border-purple-200 sm:border-0 dark:border-purple-800/60">
                            <div class="text-[11px] text-gray-500 dark:text-gray-400">Quoted Order Total:</div>
                            <div id="order-po-grand-total" class="text-lg sm:text-base font-extrabold text-purple-700 dark:text-purple-300">${money(req.totalCost || 0)}</div>
                            <div id="order-po-net-payable" class="text-[11px] font-bold text-teal-700 dark:text-teal-300"></div>
                            <div id="order-po-variance-summary" class="text-[11px] font-semibold"></div>
                        </div>
                    </div>
                </div>

                <div id="order-po-shortage-wrap" class="hidden p-3 bg-orange-50 dark:bg-orange-950/40 rounded-lg border border-orange-300 dark:border-orange-700 space-y-2">
                    <div class="flex items-start space-x-2 text-xs text-orange-900 dark:text-orange-200">
                        <i class="fas fa-balance-scale-right mt-0.5 text-orange-600 dark:text-orange-400"></i>
                        <div id="order-po-shortage-text"></div>
                    </div>
                    <div>
                        <label for="order-po-shortage-reason" class="block text-xs font-semibold uppercase tracking-wider text-orange-900 dark:text-orange-200 mb-1">
                            Shortage / Partial Purchase Reason (Required) *
                        </label>
                        <input type="text" id="order-po-shortage-reason" value="${escapeHtml(req.shortageReason || '')}" placeholder="e.g. Only 2 of 5 items bought — remaining items out of stock / cash shortage" class="w-full p-2.5 text-sm border border-orange-300 dark:border-orange-700 rounded-md bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100 focus:ring-orange-500 focus:border-orange-500">
                    </div>
                </div>

                <div id="order-po-amend-reason-wrap" class="hidden">
                    <label id="order-po-amend-reason-label" for="order-po-amend-reason" class="block text-xs font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300 mb-1">
                        ${hasUnquotedPending ? 'Vendor Quote / Proforma Reference *' : 'Price Amendment Reason *'}
                    </label>
                    <input type="text" id="order-po-amend-reason" value="${escapeHtml(req.amendmentReason || '')}" placeholder="e.g. Supplier quote entered per proforma #QT-104" class="w-full p-2.5 text-sm border border-amber-300 dark:border-amber-700 rounded-md bg-amber-50/40 dark:bg-amber-950/20 text-gray-800 dark:text-gray-100 focus:ring-amber-500 focus:border-amber-500">
                </div>

                <div id="order-po-escalation-banner" class="hidden p-3 bg-amber-50 dark:bg-amber-950/40 rounded-lg border border-amber-300 dark:border-amber-700 text-xs text-amber-900 dark:text-amber-200 flex items-start space-x-2">
                    <i class="fas fa-exclamation-triangle mt-0.5 text-amber-600 dark:text-amber-400"></i>
                    <div id="order-po-escalation-text"></div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Supplier TIN / Tax ID
                        </label>
                        <input type="text" id="order-po-tin" placeholder="e.g. 0012345678" value="${escapeHtml(req.supplierTin || '')}" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-purple-500 focus:border-purple-500 transition-colors">
                    </div>
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Payment Terms <span class="font-normal normal-case text-[10px] text-amber-700 dark:text-amber-300">(Credit terms warn &amp; alert GM)</span>
                        </label>
                        <select id="order-po-payment-terms" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-purple-500 focus:border-purple-500 transition-colors">
                            ${termsOptionsHtml}
                        </select>
                    </div>
                </div>

                <div id="order-po-credit-warning" class="hidden p-3 rounded-lg border text-xs space-y-1.5"></div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Supplier Order / Quote #
                        </label>
                        <input type="text" id="order-po-ref" placeholder="e.g. QT-2026-90" value="${escapeHtml(req.orderRef || '')}" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-purple-500 focus:border-purple-500 transition-colors">
                    </div>
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Expected Delivery Date *
                        </label>
                        <input type="date" id="order-po-delivery-date" value="${escapeHtml(req.expectedDeliveryDate || defaultDateStr)}" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-purple-500 focus:border-purple-500 transition-colors" required>
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="order-po-delivery-terms" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Delivery Terms <span class="font-normal normal-case text-[10px] text-gray-400">(printed on PO)</span>
                        </label>
                        <input type="text" id="order-po-delivery-terms" value="${escapeHtml(req.deliveryTerms || '')}" placeholder="e.g. Deliver to Central Store within 3 days" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-purple-500 focus:border-purple-500 transition-colors">
                    </div>
                    <div>
                        <label for="order-po-notes" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Purchasing Notes
                        </label>
                        <textarea id="order-po-notes" rows="2" placeholder="e.g. Vendor A delivers kitchen ware, Vendor B delivers dry foods..." class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-purple-500 focus:border-purple-500 transition-colors">${escapeHtml(req.purchasingNotes || '')}</textarea>
                    </div>
                </div>

                <div class="p-3 bg-purple-50 dark:bg-purple-950/30 rounded-lg border border-purple-200 dark:border-purple-800 text-xs text-purple-900 dark:text-purple-200 flex items-start space-x-2">
                    <i class="fas fa-shield-alt mt-0.5"></i>
                    <div>
                        <strong>Purchasing Separation of Duty:</strong> Placing the order records supplier prices and vendor assignments. Storekeeper receives physical deliveries into inventory.
                    </div>
                </div>

                </div>
                <div class="shrink-0 flex justify-end space-x-3 px-4 py-3 sm:px-6 sm:py-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-750">
                    <button type="button" id="cancel-order-po-modal-btn" class="px-4 py-2.5 sm:py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors min-h-[44px] sm:min-h-0">Cancel</button>
                    <button type="submit" id="order-po-submit-btn" class="flex-1 sm:flex-none px-5 py-2.5 sm:py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm font-semibold rounded-md transition-colors shadow min-h-[44px] sm:min-h-0">Mark as Ordered</button>
                </div>
            </form>
        </div>
    `;

    const resolveRowVendorName = (idx) => {
        const sel = modal.querySelector(`.order-po-item-vendor-select[data-index="${idx}"]`);
        const custom = modal.querySelector(`.order-po-item-custom-vendor[data-index="${idx}"]`);
        const defaultName = (document.getElementById('order-po-supplier')?.value || '').trim();
        if (!sel || !sel.value) return defaultName || 'Default Vendor';
        if (sel.value === '__custom__') return (custom?.value || '').trim() || defaultName || 'Custom Vendor';
        const opt = sel.options[sel.selectedIndex];
        return (opt?.dataset?.name || opt?.textContent || '').trim() || defaultName;
    };

    const resolveRowPurchaseUnit = (idx) => {
        const sel = modal.querySelector(`.order-po-unit-select[data-index="${idx}"]`);
        const custom = modal.querySelector(`.order-po-unit-custom[data-index="${idx}"]`);
        const qtyInp = modal.querySelector(`.order-po-qty-input[data-index="${idx}"]`);
        const fallback = qtyInp?.dataset.approvedUnit || qtyInp?.dataset.unit || 'Each';
        if (!sel) return fallback;
        if (sel.value === '__other__') return (custom?.value || '').trim() || fallback;
        return sel.value || fallback;
    };

    const refreshOrderTotals = () => {
        const lineItems = [];
        const baselineLineItems = [];
        const vendorMap = new Map();
        let hasQtyShortage = false;
        let hasOverPurchase = false;
        let hasUnitChange = false;
        let hasUnquotedBoughtPending = false;
        let boughtCount = 0;
        let notBoughtCount = 0;
        const totalRowCount = items.length;
        const shortageDescriptions = [];
        const overPurchaseDescriptions = [];
        const unitChangeDescriptions = [];

        modal.querySelectorAll('.order-po-price-input').forEach(inp => {
            const idx = inp.dataset.index;
            const row = modal.querySelector(`.order-po-item-row[data-index="${idx}"]`);
            const boughtCb = modal.querySelector(`.order-po-bought-cb[data-index="${idx}"]`);
            const nameSpan = row?.querySelector('.order-po-item-name');
            const notBoughtBadge = row?.querySelector('.order-po-not-bought-badge');
            const qtyInp = modal.querySelector(`.order-po-qty-input[data-index="${idx}"]`);
            const unitSel = modal.querySelector(`.order-po-unit-select[data-index="${idx}"]`);
            const unitCustom = modal.querySelector(`.order-po-unit-custom[data-index="${idx}"]`);
            const factorWrap = modal.querySelector(`.order-po-factor-wrap[data-index="${idx}"]`);
            const factorInp = modal.querySelector(`.order-po-factor-input[data-index="${idx}"]`);
            const factorUnitSel = modal.querySelector(`.order-po-factor-unit-select[data-index="${idx}"]`);
            const factorUnitCustom = modal.querySelector(`.order-po-factor-unit-custom[data-index="${idx}"]`);
            const vendorSel = modal.querySelector(`.order-po-item-vendor-select[data-index="${idx}"]`);
            const vendorCustom = modal.querySelector(`.order-po-item-custom-vendor[data-index="${idx}"]`);
            const unitLbl = factorWrap?.querySelector('.order-po-unit-lbl');
            const priceUnitHint = modal.querySelector(`.order-po-price-unit-hint[data-index="${idx}"]`);

            const isChecked = boughtCb ? boughtCb.checked : true;
            const approvedQty = parseFloat(qtyInp?.dataset.approved ?? inp.dataset.qty) || 0;
            const approvedUnit = qtyInp?.dataset.approvedUnit || qtyInp?.dataset.unit || 'Each';
            const baseUnit = qtyInp?.dataset.baseUnit || approvedUnit;
            const approvedFactor = parseFloat(qtyInp?.dataset.approvedFactor) || 1;
            const pkgSize = parseFloat(qtyInp?.dataset.pkgSize) || 1;
            const purchaseUnit = resolveRowPurchaseUnit(idx);
            const rawQty = qtyInp ? parseFloat(qtyInp.value) : approvedQty;
            const rawFactor = factorInp ? parseFloat(factorInp.value) : 1;
            const chosenFactorUnit = !factorUnitSel
                ? baseUnit
                : (factorUnitSel.value === '__other__' ? ((factorUnitCustom?.value || '').trim() || baseUnit) : (factorUnitSel.value || baseUnit));
            const rawPrice = parseFloat(inp.value);

            const selRes = resolvePoLineSelection({
                item: {
                    quantity: approvedQty,
                    originalUnit: approvedUnit,
                    baseUnit,
                    approvedBaseFactor: approvedFactor,
                    packageSize: pkgSize,
                    price: parseFloat(inp.dataset.prev) || parseFloat(inp.dataset.est) || 0
                },
                req,
                isBought: isChecked,
                rawOrderedQty: isChecked ? (Number.isFinite(rawQty) ? rawQty : approvedQty) : 0,
                purchaseUnit,
                rawFactor,
                factorUnit: chosenFactorUnit,
                quotedPrice: Number.isFinite(rawPrice) ? rawPrice : 0
            });
            const { lineEval, resolvedConv } = selRes;

            if (row) {
                row.classList.toggle('opacity-60', !isChecked);
                row.classList.toggle('bg-gray-50', !isChecked);
                row.classList.toggle('dark:bg-gray-800/50', !isChecked);
            }
            if (nameSpan) {
                nameSpan.classList.toggle('line-through', !isChecked);
                nameSpan.classList.toggle('text-gray-500', !isChecked);
                nameSpan.classList.toggle('dark:text-gray-400', !isChecked);
            }
            if (notBoughtBadge) notBoughtBadge.classList.toggle('hidden', isChecked);
            [qtyInp, unitSel, unitCustom, factorInp, factorUnitSel, factorUnitCustom, vendorSel, vendorCustom, inp].forEach(el => {
                if (el) el.disabled = !isChecked;
            });
            if (!isChecked) {
                if (unitCustom) unitCustom.required = false;
                if (factorUnitCustom) factorUnitCustom.required = false;
                if (vendorCustom) vendorCustom.required = false;
            } else if (vendorCustom) {
                vendorCustom.required = vendorSel?.value === '__custom__';
            }

            if (factorWrap) factorWrap.classList.toggle('hidden', !isChecked || !lineEval.unitChanged);
            if (factorUnitCustom) {
                const showCustomFactorUnit = isChecked && lineEval.unitChanged && factorUnitSel?.value === '__other__';
                factorUnitCustom.classList.toggle('hidden', !showCustomFactorUnit);
                factorUnitCustom.required = showCustomFactorUnit;
            }
            if (unitCustom) {
                const showCustomUnit = isChecked && unitSel?.value === '__other__';
                unitCustom.classList.toggle('hidden', !showCustomUnit);
                unitCustom.required = showCustomUnit;
            }
            if (unitLbl) unitLbl.textContent = lineEval.purchaseUnit;
            if (priceUnitHint) priceUnitHint.textContent = selRes.notPurchased ? 'reference price kept' : `per ${lineEval.purchaseUnit}`;

            const est = parseFloat(inp.dataset.est) || 0;
            const prevUnit = parseFloat(inp.dataset.prev) || est;
            const wasUnknown = inp.dataset.unknown === '1';
            const price = selRes.unitPrice;
            const lineTotal = selRes.lineTotal;

            if (selRes.notPurchased) {
                notBoughtCount += 1;
            } else {
                boughtCount += 1;
                if (!req.amendmentApprovedAt && wasUnknown) hasUnquotedBoughtPending = true;
            }

            lineItems.push({ qty: lineEval.orderedQty, quantity: lineEval.orderedQty, price });
            baselineLineItems.push({
                qty: lineEval.equivalentBaseQty,
                quantity: lineEval.equivalentBaseQty,
                price: approvedFactor > 0 ? (prevUnit / approvedFactor) : prevUnit
            });

            const itemName = qtyInp?.dataset.name || 'Item';
            if (selRes.notPurchased) {
                hasQtyShortage = true;
                shortageDescriptions.push(`${itemName}: Not bought (0 of ${lineEval.approvedBaseQty} ${baseUnit})`);
            } else {
                if (lineEval.unitChanged) {
                    hasUnitChange = true;
                    const factorLabel = resolvedConv.converted
                        ? `${resolvedConv.factorValue} ${resolvedConv.factorUnit} (${lineEval.conversionFactor} ${baseUnit})`
                        : `${lineEval.conversionFactor} ${baseUnit}`;
                    unitChangeDescriptions.push(`${itemName}: ${approvedUnit} → ${lineEval.purchaseUnit} (1 ${lineEval.purchaseUnit} = ${factorLabel})`);
                }
                if (lineEval.isShortage) {
                    hasQtyShortage = true;
                    shortageDescriptions.push(`${itemName}: ${lineEval.equivalentBaseQty} of ${lineEval.approvedBaseQty} ${baseUnit}`);
                } else if (lineEval.isOverPurchase) {
                    hasOverPurchase = true;
                    overPurchaseDescriptions.push(`${itemName}: ${lineEval.equivalentBaseQty} vs ${lineEval.approvedBaseQty} ${baseUnit} (+${lineEval.deltaBaseQty})`);
                }
            }

            const qtyDeltaEl = modal.querySelector(`.order-po-qty-delta[data-index="${idx}"]`);
            if (qtyDeltaEl) {
                if (selRes.notPurchased) {
                    qtyDeltaEl.textContent = isChecked ? 'Qty is 0 (marked Not Bought)' : 'Skipped — will ask Dept consent';
                    qtyDeltaEl.className = 'order-po-qty-delta text-[10px] mt-0.5 font-semibold text-rose-600 dark:text-rose-400';
                } else if (lineEval.isShortage) {
                    qtyDeltaEl.textContent = `= ${lineEval.equivalentBaseQty} ${baseUnit} (Short -${roundQty(Math.abs(lineEval.deltaBaseQty), 3)})`;
                    qtyDeltaEl.className = 'order-po-qty-delta text-[10px] mt-0.5 font-bold text-orange-600 dark:text-orange-400';
                } else if (lineEval.isOverPurchase) {
                    qtyDeltaEl.textContent = `= ${lineEval.equivalentBaseQty} ${baseUnit} (+${lineEval.deltaBaseQty} over)`;
                    qtyDeltaEl.className = 'order-po-qty-delta text-[10px] mt-0.5 font-bold text-amber-700 dark:text-amber-300';
                } else if (lineEval.unitChanged) {
                    qtyDeltaEl.textContent = `= ${lineEval.equivalentBaseQty} ${baseUnit} (Exact match)`;
                    qtyDeltaEl.className = 'order-po-qty-delta text-[10px] mt-0.5 font-semibold text-purple-700 dark:text-purple-300';
                } else {
                    qtyDeltaEl.textContent = '';
                    qtyDeltaEl.className = 'order-po-qty-delta text-[10px] mt-0.5';
                }
            }

            if (!selRes.notPurchased) {
                const vName = resolveRowVendorName(idx);
                if (vName) {
                    const cur = vendorMap.get(vName) || { count: 0, total: 0 };
                    cur.count += 1;
                    cur.total = roundQty(cur.total + lineTotal, 2);
                    vendorMap.set(vName, cur);
                }
            }

            const lineEl = modal.querySelector(`.order-po-line-total[data-index="${idx}"]`);
            if (lineEl) lineEl.textContent = money(lineTotal);
            const deltaEl = modal.querySelector(`.order-po-line-delta[data-index="${idx}"]`);
            if (deltaEl) {
                if (selRes.notPurchased) {
                    deltaEl.className = 'order-po-line-delta text-[10px] font-semibold text-rose-600 dark:text-rose-400';
                    deltaEl.textContent = 'Excluded';
                } else if (wasUnknown && price > 0) {
                    deltaEl.className = 'order-po-line-delta text-[10px] font-semibold text-blue-600 dark:text-blue-400';
                    deltaEl.textContent = 'Quoted';
                } else if (!wasUnknown) {
                    const estPerPurchaseUnit = lineEval.conversionFactor > 0 ? roundQty(est * lineEval.conversionFactor, 2) : est;
                    const diff = roundQty(price - estPerPurchaseUnit, 2);
                    if (Math.abs(diff) > 0.009) {
                        const sign = diff > 0 ? '+' : '';
                        deltaEl.className = `order-po-line-delta text-[10px] font-semibold ${diff > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`;
                        deltaEl.textContent = `${sign}${money(diff)}/${lineEval.purchaseUnit}`;
                    } else {
                        deltaEl.textContent = '';
                    }
                } else {
                    deltaEl.textContent = '';
                }
            }
        });

        const toggleAllCb = document.getElementById('order-po-toggle-all-bought');
        if (toggleAllCb) {
            const checkedBoxCount = Array.from(modal.querySelectorAll('.order-po-bought-cb')).filter(cb => cb.checked).length;
            toggleAllCb.checked = totalRowCount > 0 && checkedBoxCount === totalRowCount;
            toggleAllCb.indeterminate = checkedBoxCount > 0 && checkedBoxCount < totalRowCount;
        }
        const selSumEl = document.getElementById('order-po-selection-summary');
        if (selSumEl) {
            if (notBoughtCount > 0) {
                selSumEl.innerHTML = `<span class="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-200 font-bold">${boughtCount} of ${totalRowCount} bought &bull; ${notBoughtCount} not bought</span>`;
            } else {
                selSumEl.textContent = `${totalRowCount} of ${totalRowCount} items selected`;
            }
        }

        const vSumEl = document.getElementById('order-po-vendor-summary');
        if (vSumEl) {
            if (vendorMap.size > 0) {
                const pills = Array.from(vendorMap.entries()).map(([name, info]) =>
                    `<span class="inline-flex items-center px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/50 border border-purple-200 dark:border-purple-700 font-semibold">${escapeHtml(name)}: ${info.count} item${info.count === 1 ? '' : 's'} (${money(info.total)})</span>`
                ).join('');
                vSumEl.innerHTML = `<span class="font-bold mr-1">Vendors (${vendorMap.size}):</span>${pills}`;
            } else {
                vSumEl.innerHTML = '';
            }
        }

        const taxRate = parseFloat(document.getElementById('order-po-tax-rate')?.value) || 0;
        const taxIncluded = Boolean(document.getElementById('order-po-tax-included')?.checked);
        const whtRate = Math.max(0, Math.min(100, parseFloat(document.getElementById('order-po-wht-rate')?.value) || 0));
        const discountAmount = parseFloat(document.getElementById('order-po-discount')?.value) || 0;
        const totals = computeRequestTotals({ items: lineItems, taxRate, discountAmount, taxIncluded });
        const whtAmount = computeWhtAmount(totals.totalCost, whtRate, { taxRate });
        const netPayableAfterWht = roundQty(Math.max(0, totals.totalCost - whtAmount), 2);
        const proportionalCeiling = hasQtyShortage
            ? computeRequestTotals({ items: baselineLineItems, taxRate, discountAmount, taxIncluded }).totalCost
            : approvedCeiling;

        const grandEl = document.getElementById('order-po-grand-total');
        if (grandEl) grandEl.textContent = money(totals.totalCost);
        const whtPrevEl = document.getElementById('order-po-wht-preview');
        if (whtPrevEl) whtPrevEl.textContent = whtAmount > 0 ? `-${money(whtAmount)}` : '';
        const netPayEl = document.getElementById('order-po-net-payable');
        if (netPayEl) netPayEl.textContent = whtAmount > 0 ? `Net to Vendor: ${money(netPayableAfterWht)} (WHT ${whtRate}%)` : '';

        const budgetImpact = computeBudgetImpact({
            req: { ...req, totalCost: totals.totalCost, actualTotalCost: totals.totalCost },
            budgets: state.budgetsCache,
            requests: state.allRequestsCache,
            hotelSettings: getHotelSettings()
        });
        const evalRes = evaluatePriceAmendment({
            originalTotal: proportionalCeiling,
            amendedTotal: totals.totalCost,
            tolerancePct: Number(cfg.priceAmendmentTolerancePct ?? 5),
            budgetImpact,
            hasUnquotedItems: hasUnquotedBoughtPending
        });

        const requiresGmApproval = evalRes.requiresReapproval || hasOverPurchase;

        const varEl = document.getElementById('order-po-variance-summary');
        const shortageWrap = document.getElementById('order-po-shortage-wrap');
        const shortageText = document.getElementById('order-po-shortage-text');
        const shortageInput = document.getElementById('order-po-shortage-reason');
        const reasonWrap = document.getElementById('order-po-amend-reason-wrap');
        const reasonInput = document.getElementById('order-po-amend-reason');
        const reasonLbl = document.getElementById('order-po-amend-reason-label');
        const escBanner = document.getElementById('order-po-escalation-banner');
        const escText = document.getElementById('order-po-escalation-text');
        const submitBtn = document.getElementById('order-po-submit-btn');

        if (shortageWrap && shortageText && shortageInput) {
            shortageWrap.classList.toggle('hidden', !hasQtyShortage);
            shortageInput.required = hasQtyShortage;
            if (hasQtyShortage) {
                shortageText.innerHTML = `<strong>Partial Purchase / Dept Consent Required:</strong> Reducing to <strong>${escapeHtml(shortageDescriptions.join(', '))}</strong>. Submitting notifies the requesting department for permission and alerts <strong>GM &amp; Finance Manager</strong> immediately.`;
            }
        }

        if (varEl) {
            if (boughtCount === 0) {
                varEl.className = 'text-[11px] font-bold text-rose-600 dark:text-rose-400';
                varEl.textContent = 'Check at least 1 bought item to submit';
            } else if (hasUnquotedBoughtPending && totals.totalCost > 0) {
                varEl.className = 'text-[11px] font-bold text-amber-700 dark:text-amber-300';
                varEl.textContent = 'First-time quote entered for unpriced item(s)';
            } else if (hasOverPurchase) {
                varEl.className = 'text-[11px] font-bold text-amber-700 dark:text-amber-300';
                varEl.textContent = `Over-purchase (${overPurchaseDescriptions.join('; ')})`;
            } else if (!evalRes.isChanged) {
                varEl.className = 'text-[11px] font-semibold text-gray-500 dark:text-gray-400';
                varEl.textContent = hasUnitChange
                    ? 'Unit converted — total matches estimate'
                    : (hasQtyShortage ? 'Unit cost matches estimate (reduced qty)' : 'Matches approved estimate');
            } else {
                const sign = evalRes.deltaAmount > 0 ? '+' : '';
                varEl.className = `text-[11px] font-bold ${evalRes.isIncrease ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}`;
                varEl.textContent = `${sign}${money(evalRes.deltaAmount)} (${sign}${evalRes.deltaPct}%) vs estimate`;
            }
        }
        const needPriceReason = evalRes.isChanged || evalRes.hasFirstTimeQuotes || hasOverPurchase || hasUnitChange;
        if (reasonWrap && reasonInput) {
            reasonWrap.classList.toggle('hidden', !needPriceReason);
            reasonInput.required = needPriceReason;
            if (reasonLbl) {
                reasonLbl.textContent = hasOverPurchase
                    ? 'Over-Purchase / Unit Amendment Reason *'
                    : (hasUnitChange ? 'Unit Conversion / Quote Note *' : (hasUnquotedPending ? 'Vendor Quote / Proforma Reference *' : 'Price Amendment Reason *'));
            }
        }
        if (escBanner && escText && submitBtn) {
            if (hasQtyShortage) {
                escBanner.classList.toggle('hidden', !requiresGmApproval);
                if (requiresGmApproval) {
                    escText.innerHTML = `<strong>Note:</strong> Price / over-purchase change will ALSO go to <strong>General Manager</strong> after the requesting department accepts the reduced quantity.`;
                }
                submitBtn.textContent = 'Ask Dept Permission & Alert GM';
                submitBtn.className = 'px-5 py-2 bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold rounded-md transition-colors shadow';
            } else if (requiresGmApproval) {
                const reasons = [];
                if (hasOverPurchase) reasons.push(`over-purchase (${overPurchaseDescriptions.join(', ')})`);
                if (hasUnitChange) reasons.push(`unit change (${unitChangeDescriptions.join(', ')})`);
                if (evalRes.hasFirstTimeQuotes) {
                    reasons.push('department requested unknown-price item(s) now priced');
                } else if (evalRes.exceedsTolerance) {
                    reasons.push(`increase of +${evalRes.deltaPct}% exceeds the ${evalRes.tolerancePct}% auto-approve limit`);
                }
                if (evalRes.causesNewOverrun) {
                    reasons.push(`exceeds ${req.department} monthly budget by ${money(budgetImpact.exceededBy)}`);
                }
                escBanner.classList.remove('hidden');
                escText.innerHTML = `<strong>GM Sign-Off Required:</strong> ${escapeHtml(reasons.join(' & '))}. Submitting routes this purchase to the <strong>General Manager</strong> in Approvals before final placement.`;
                submitBtn.textContent = hasOverPurchase ? 'Submit Over-Purchase for GM Approval' : (hasUnquotedPending ? 'Submit Quote for GM Sign-Off' : 'Submit Amendment for Approval');
                submitBtn.className = 'px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-md transition-colors shadow';
            } else {
                escBanner.classList.add('hidden');
                submitBtn.textContent = 'Mark as Ordered';
                submitBtn.className = 'px-5 py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm font-semibold rounded-md transition-colors shadow';
            }
        }

        const creditWarnEl = document.getElementById('order-po-credit-warning');
        if (creditWarnEl) {
            const selTerms = normalizePaymentTerm(document.getElementById('order-po-payment-terms')?.value);
            const isCreditTerm = isCreditPaymentTerm(selTerms);
            const selVendorIds = [];
            const selVendorNames = [];
            const hdrVid = (document.getElementById('order-po-vendor-id')?.value || '').trim();
            const hdrName = (document.getElementById('order-po-supplier')?.value || '').trim();
            if (hdrVid) selVendorIds.push(hdrVid);
            if (hdrName) selVendorNames.push(hdrName);
            modal.querySelectorAll('.order-po-item-vendor-select').forEach(sel => {
                const idx = sel.dataset.index;
                const rowCb = modal.querySelector(`.order-po-bought-cb[data-index="${idx}"]`);
                if (rowCb && !rowCb.checked) return;
                if (sel.value === '__custom__') {
                    const cName = (modal.querySelector(`.order-po-item-custom-vendor[data-index="${idx}"]`)?.value || '').trim();
                    if (cName) selVendorNames.push(cName);
                } else if (sel.value) {
                    selVendorIds.push(sel.value);
                    const optName = (sel.options[sel.selectedIndex]?.dataset?.name || '').trim();
                    if (optName) selVendorNames.push(optName);
                }
            });
            const creditInfo = findUnpaidCreditPOs(state.allRequestsCache, {
                excludeRequestId: req.id,
                vendorIds: selVendorIds,
                vendorNames: selVendorNames
            });
            const dueIso = computePaymentDueDateIso(new Date(), selTerms);
            const formatList = (rows) => rows.slice(0, 4).map(r =>
                `<li><span class="font-mono font-bold">${escapeHtml(r.ref)}</span> — ${escapeHtml(r.supplier)}: <strong>${money(r.balanceDue)}</strong> (${escapeHtml(r.paymentTerms)}${r.dueDate ? `, due ${escapeHtml(r.dueDate)}` : ''})${r.isOverdue ? ' <span class="px-1 rounded bg-rose-600 text-white text-[9px] font-bold">OVERDUE</span>' : ''}</li>`
            ).join('') + (rows.length > 4 ? `<li class="italic">+${rows.length - 4} more unpaid credit PO(s)</li>` : '');

            if (isCreditTerm) {
                const hasSame = creditInfo.sameVendorUnpaid.length > 0;
                const hasAny = creditInfo.allUnpaid.length > 0;
                creditWarnEl.className = hasSame
                    ? 'p-3 rounded-lg border-2 border-rose-400 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-950 dark:text-rose-100 space-y-1.5'
                    : (hasAny
                        ? 'p-3 rounded-lg border-2 border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-950 dark:text-amber-100 space-y-1.5'
                        : 'p-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1');
                creditWarnEl.innerHTML = `
                    <div class="font-bold flex flex-wrap items-center gap-1.5">
                        <i class="fas fa-credit-card ${hasSame ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}"></i>
                        <span>CREDIT PURCHASE — ${escapeHtml(selTerms)} (Est. Due: ${escapeHtml(dueIso)})</span>
                    </div>
                    <div class="text-[11px] opacity-90">This order will be flagged visibly as <strong>CREDIT</strong>, and <strong>GM &amp; Finance</strong> will be alerted when placed.</div>
                    ${hasSame ? `<div class="pt-1 border-t border-rose-300/70 dark:border-rose-800"><div class="font-bold text-rose-800 dark:text-rose-200"><i class="fas fa-exclamation-triangle mr-1"></i>Warning: Same vendor already has ${creditInfo.sameVendorUnpaid.length} unpaid credit PO(s) (${money(creditInfo.sameVendorBalance)}):</div><ul class="list-disc pl-4 mt-0.5 space-y-0.5 text-[11px]">${formatList(creditInfo.sameVendorUnpaid)}</ul></div>` : ''}
                    ${creditInfo.otherVendorUnpaid.length > 0 ? `<div class="pt-1 border-t ${hasSame ? 'border-rose-200/70 dark:border-rose-800/70' : 'border-amber-300/70 dark:border-amber-800'}"><div class="font-semibold"><i class="fas fa-info-circle mr-1"></i>${hasSame ? 'Other vendors also have' : 'Notice: There are already'} ${creditInfo.otherVendorUnpaid.length} unpaid credit PO(s) open (${money(roundQty(creditInfo.totalUnpaidBalance - creditInfo.sameVendorBalance, 2))}${creditInfo.overdueCount > 0 ? ` • ${creditInfo.overdueCount} overdue hotel-wide` : ''}):</div><ul class="list-disc pl-4 mt-0.5 space-y-0.5 text-[11px]">${formatList(creditInfo.otherVendorUnpaid)}</ul></div>` : ''}
                    ${!hasAny ? `<div class="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold"><i class="fas fa-check-circle mr-1"></i>No other unpaid credit POs currently open.</div>` : ''}
                `;
                creditWarnEl.classList.remove('hidden');
            } else if (creditInfo.sameVendorUnpaid.length > 0) {
                creditWarnEl.className = 'p-2.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50/70 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 space-y-1';
                creditWarnEl.innerHTML = `<div class="font-semibold"><i class="fas fa-info-circle mr-1"></i>Selected vendor has ${creditInfo.sameVendorUnpaid.length} existing unpaid credit PO(s) totaling <strong>${money(creditInfo.sameVendorBalance)}</strong>.</div><ul class="list-disc pl-4 text-[11px] space-y-0.5">${formatList(creditInfo.sameVendorUnpaid)}</ul>`;
                creditWarnEl.classList.remove('hidden');
            } else if (creditInfo.allUnpaid.length > 0) {
                creditWarnEl.className = 'p-2.5 rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20 text-[11px] text-amber-900 dark:text-amber-200';
                creditWarnEl.innerHTML = `<i class="fas fa-credit-card mr-1 text-amber-600 dark:text-amber-400"></i><strong>${creditInfo.allUnpaid.length} unpaid credit PO(s)</strong> currently open (${money(creditInfo.totalUnpaidBalance)}${creditInfo.overdueCount > 0 ? ` • <span class="text-rose-600 dark:text-rose-400 font-bold">${creditInfo.overdueCount} overdue</span>` : ''}). Choosing a <strong>(Credit)</strong> payment term above will trigger a warning and alert GM &amp; Finance.`;
                creditWarnEl.classList.remove('hidden');
            } else {
                creditWarnEl.classList.add('hidden');
                creditWarnEl.innerHTML = '';
            }
        }
    };

    modal.querySelectorAll('.order-po-bought-cb').forEach(cb => {
        cb.addEventListener('change', () => {
            const idx = cb.dataset.index;
            const qtyInp = modal.querySelector(`.order-po-qty-input[data-index="${idx}"]`);
            if (qtyInp) {
                if (!cb.checked) {
                    const curVal = parseFloat(qtyInp.value);
                    if (Number.isFinite(curVal) && curVal > 0) qtyInp.dataset.prevQty = String(curVal);
                    qtyInp.value = 0;
                } else {
                    qtyInp.value = qtyInp.dataset.prevQty || qtyInp.dataset.approved || 1;
                }
            }
            refreshOrderTotals();
        });
    });
    document.getElementById('order-po-toggle-all-bought')?.addEventListener('change', (ev) => {
        const nextChecked = Boolean(ev.target.checked);
        modal.querySelectorAll('.order-po-bought-cb').forEach(cb => {
            if (cb.checked === nextChecked) return;
            cb.checked = nextChecked;
            const idx = cb.dataset.index;
            const qtyInp = modal.querySelector(`.order-po-qty-input[data-index="${idx}"]`);
            if (qtyInp) {
                if (!nextChecked) {
                    const curVal = parseFloat(qtyInp.value);
                    if (Number.isFinite(curVal) && curVal > 0) qtyInp.dataset.prevQty = String(curVal);
                    qtyInp.value = 0;
                } else {
                    qtyInp.value = qtyInp.dataset.prevQty || qtyInp.dataset.approved || 1;
                }
            }
        });
        refreshOrderTotals();
    });
    modal.querySelectorAll('.order-po-qty-input').forEach(inp => inp.addEventListener('input', refreshOrderTotals));
    modal.querySelectorAll('.order-po-factor-input').forEach(inp => inp.addEventListener('input', refreshOrderTotals));
    modal.querySelectorAll('.order-po-factor-unit-custom').forEach(inp => inp.addEventListener('input', refreshOrderTotals));
    modal.querySelectorAll('.order-po-factor-unit-select').forEach(sel => {
        sel.addEventListener('change', () => {
            const idx = sel.dataset.index;
            const customInp = modal.querySelector(`.order-po-factor-unit-custom[data-index="${idx}"]`);
            if (customInp) {
                const isOther = sel.value === '__other__';
                customInp.classList.toggle('hidden', !isOther);
                customInp.required = isOther;
            }
            refreshOrderTotals();
        });
    });
    modal.querySelectorAll('.order-po-unit-custom').forEach(inp => inp.addEventListener('input', refreshOrderTotals));
    modal.querySelectorAll('.order-po-unit-select').forEach(sel => {
        sel.addEventListener('change', () => {
            const idx = sel.dataset.index;
            const customInp = modal.querySelector(`.order-po-unit-custom[data-index="${idx}"]`);
            const factorInp = modal.querySelector(`.order-po-factor-input[data-index="${idx}"]`);
            const factorUnitSel = modal.querySelector(`.order-po-factor-unit-select[data-index="${idx}"]`);
            const qtyInp = modal.querySelector(`.order-po-qty-input[data-index="${idx}"]`);
            const isOther = sel.value === '__other__';
            if (customInp) {
                customInp.classList.toggle('hidden', !isOther);
                customInp.required = isOther;
            }
            if (!isOther && factorInp && qtyInp) {
                const baseUnit = qtyInp.dataset.baseUnit || qtyInp.dataset.approvedUnit || 'Each';
                const pkgSize = parseFloat(qtyInp.dataset.pkgSize) || 1;
                const suggested = sel.value.toLowerCase() === baseUnit.toLowerCase()
                    ? 1
                    : getUnitConversionFactor(sel.value, baseUnit, pkgSize);
                factorInp.value = suggested > 0 ? suggested : 1;
                if (factorUnitSel) factorUnitSel.value = UNITS.includes(baseUnit) ? baseUnit : factorUnitSel.value;
            }
            refreshOrderTotals();
        });
    });
    modal.querySelectorAll('.order-po-price-input').forEach(inp => inp.addEventListener('input', refreshOrderTotals));
    modal.querySelectorAll('.order-po-item-vendor-select').forEach(sel => {
        sel.addEventListener('change', () => {
            const idx = sel.dataset.index;
            const customInp = modal.querySelector(`.order-po-item-custom-vendor[data-index="${idx}"]`);
            if (customInp) {
                const isCustom = sel.value === '__custom__';
                customInp.classList.toggle('hidden', !isCustom);
                customInp.required = isCustom;
            }
            refreshOrderTotals();
        });
    });
    modal.querySelectorAll('.order-po-item-custom-vendor').forEach(inp => inp.addEventListener('input', refreshOrderTotals));
    document.getElementById('order-po-supplier')?.addEventListener('input', refreshOrderTotals);
    document.getElementById('order-po-discount')?.addEventListener('input', refreshOrderTotals);
    document.getElementById('order-po-tax-rate')?.addEventListener('input', refreshOrderTotals);
    document.getElementById('order-po-tax-included')?.addEventListener('change', refreshOrderTotals);
    document.getElementById('order-po-wht-rate')?.addEventListener('input', refreshOrderTotals);
    document.getElementById('order-po-payment-terms')?.addEventListener('change', refreshOrderTotals);
    document.getElementById('apply-header-vendor-all-btn')?.addEventListener('click', () => {
        modal.querySelectorAll('.order-po-item-vendor-select').forEach(sel => {
            sel.value = '';
            const idx = sel.dataset.index;
            const customInp = modal.querySelector(`.order-po-item-custom-vendor[data-index="${idx}"]`);
            if (customInp) {
                customInp.classList.add('hidden');
                customInp.required = false;
                customInp.value = '';
            }
        });
        refreshOrderTotals();
    });
    refreshOrderTotals();

    const vSelect = document.getElementById('order-po-vendor-select');
    if (vSelect) {
        vSelect.addEventListener('change', () => {
            const opt = vSelect.options[vSelect.selectedIndex];
            const vid = vSelect.value;
            document.getElementById('order-po-vendor-id').value = vid || '';
            if (vid && opt) {
                document.getElementById('order-po-supplier').value = opt.dataset.name || '';
                document.getElementById('order-po-tin').value = opt.dataset.tin || '';
                const termsEl = document.getElementById('order-po-payment-terms');
                if (termsEl && opt.dataset.terms) termsEl.value = opt.dataset.terms;
            }
            refreshOrderTotals();
        });
    }

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-order-po-modal-btn').addEventListener('click', hideOrderPOModal);
    document.getElementById('cancel-order-po-modal-btn').addEventListener('click', hideOrderPOModal);
}

export function hideOrderPOModal() {
    const modal = document.getElementById('order-po-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Modals — Flow B: Receive PO Goods into Store (Storekeeper Action — Stock INCREASES)
// ============================================================================

export function showReceiveGoodsModal(req) {
    const modal = document.getElementById('receive-goods-modal');
    if (!modal) return;

    const curr = escapeHtml(getHotelSettings().currency);
    const assignedVendors = extractRequestVendors(req);
    const isDirectEligible = isPurchaseRequest(req) &&
        Boolean(req.department && req.department !== 'Store' && req.department !== 'Purchasing') &&
        hasPermission(state.userRole, 'issue_store_stock');
    const defaultDirectChecked = isDirectEligible && isDepartmentDirectPurchase(req);

    const itemsRowsHtml = (req.items || []).map((item, idx) => {
        const orderedQty = Number(item.quantity || 0);
        const isNotBought = Boolean(item.notPurchased);
        const receivedQty = Number(item.receivedQuantity || 0);
        const remainingQty = isNotBought ? 0 : Math.max(0, roundQty(orderedQty - receivedQty));
        const currentPrice = Number(item.price || 0);
        const invItem = findInventoryItem(item);
        const conversionFactor = Number(item.conversionFactor) || (invItem ? getUnitConversionFactor(item.unit, invItem.unit, invItem.packageSize) : (DEFAULT_UNIT_MULTIPLIERS[item.unit] || 1));
        const safeUnit = escapeHtml(item.unit || 'Units');
        const safeBaseUnit = escapeHtml(invItem?.unit || item.baseUnit || 'units');
        const prevBasePrice = Number(invItem?.price || 0);
        const actualBaseNow = conversionFactor > 0 ? (currentPrice / conversionFactor) : currentPrice;
        const pctDelta = computePriceChangePct(prevBasePrice, actualBaseNow);
        const itemVendorName = (item.supplier || req.supplier || '').trim();
        const packageNote = !isNotBought && conversionFactor !== 1
            ? `<div class="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">1 ${safeUnit} = ${conversionFactor} ${safeBaseUnit}</div>`
            : '';
        const vendorNote = !isNotBought && itemVendorName
            ? `<div class="text-[10px] text-purple-700 dark:text-purple-300 font-semibold mt-0.5"><i class="fas fa-store mr-0.5"></i>${escapeHtml(itemVendorName)}</div>`
            : '';
        const baseCostNote = !isNotBought && conversionFactor !== 1 && currentPrice > 0
            ? `<div class="text-[10px] text-gray-400 text-right mt-0.5">≈ ${(currentPrice / conversionFactor).toFixed(2)} ${curr} / ${safeBaseUnit}</div>`
            : '';
        let varianceBadge = '';
        if (!isNotBought && pctDelta !== null && Math.abs(pctDelta) >= 5) {
            const cls = pctDelta > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400';
            varianceBadge = `<div class="text-[10px] font-bold ${cls} text-right mt-0.5">${pctDelta > 0 ? `+${pctDelta}% vs last` : `${pctDelta}% vs last`}</div>`;
        }

        return `
            <tr class="receive-goods-item-row border-b border-gray-150 dark:border-gray-700/60 ${isNotBought ? 'opacity-55 bg-gray-50 dark:bg-gray-800/50' : 'hover:bg-gray-50/50 dark:hover:bg-gray-755'}" data-vendor="${escapeHtml(itemVendorName.toLowerCase())}" data-not-bought="${isNotBought ? '1' : '0'}">
                <td class="py-3 px-2.5">
                    <div class="font-medium text-gray-900 dark:text-gray-100">${isNotBought ? `<span class="line-through text-gray-500">${escapeHtml(item.name)}</span> <span class="ml-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200 text-[9px] font-bold uppercase">Not Bought</span>` : escapeHtml(item.name)}</div>
                    <div class="text-xs text-gray-500 dark:text-gray-400">${safeUnit}</div>
                    ${packageNote}
                    ${vendorNote}
                    ${!isNotBought ? `<div class="mt-1.5 flex flex-wrap gap-1.5">
                        <input type="text" class="receive-goods-batch-input w-24 p-1 text-[10px] border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700" data-index="${idx}" placeholder="Batch #" title="Optional Batch / Lot # for FEFO tracking">
                        <input type="date" class="receive-goods-expiry-input w-30 p-1 text-[10px] border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700" data-index="${idx}" title="Optional Expiry Date for 30-day Expiring Soon alerts">
                    </div>` : ''}
                </td>
                <td class="py-3 px-2 text-center font-semibold text-gray-700 dark:text-gray-300">
                    ${orderedQty}
                    ${!isNotBought && conversionFactor !== 1 ? `<div class="text-[10px] text-gray-400">(${roundQty(orderedQty * conversionFactor)} base)</div>` : ''}
                </td>
                <td class="py-3 px-2 text-center text-xs text-gray-500 dark:text-gray-400">
                    ${receivedQty}
                </td>
                <td class="py-3 px-2 text-center font-bold ${isNotBought ? 'text-gray-400' : 'text-amber-600 dark:text-amber-400'}">
                    ${remainingQty}
                </td>
                <td class="py-3 px-2 text-center">
                    <input type="number"
                        step="any"
                        class="receive-goods-qty-input w-20 p-1.5 text-sm font-bold border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-center focus:ring-emerald-500 focus:border-emerald-500 disabled:opacity-50"
                        data-index="${idx}"
                        data-remaining="${remainingQty}"
                        min="0"
                        max="${remainingQty}"
                        value="${remainingQty}" ${isNotBought ? 'disabled' : ''}>
                </td>
                <td class="py-3 px-2 text-center">
                    <input type="number"
                        step="any"
                        class="receive-goods-damaged-input w-20 p-1.5 text-sm font-semibold border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-rose-700 dark:text-rose-300 text-center focus:ring-rose-500 focus:border-rose-500 disabled:opacity-50"
                        data-index="${idx}"
                        min="0"
                        max="${remainingQty}"
                        value="0"
                        title="Damaged, rejected, or short units" ${isNotBought ? 'disabled' : ''}>
                </td>
                <td class="py-3 px-2.5 text-right">
                    <input type="number"
                        step="0.01"
                        class="receive-goods-price-input w-24 p-1.5 text-sm font-semibold border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-right focus:ring-emerald-500 focus:border-emerald-500 disabled:opacity-50"
                        data-index="${idx}"
                        data-prev-base-price="${prevBasePrice}"
                        data-factor="${conversionFactor}"
                        min="0"
                        value="${currentPrice.toFixed(2)}" ${isNotBought ? 'disabled' : ''}>
                    ${baseCostNote}
                    <div class="receive-price-delta-hint" data-index="${idx}">${varianceBadge}</div>
                </td>
            </tr>
        `;
    }).join('');

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-3xl transition-colors duration-300 overflow-hidden mx-4 max-h-[90vh] flex flex-col">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <div>
                    <h3 class="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                        <i class="fas fa-truck-loading mr-2 text-emerald-600"></i> Receive Goods into Store
                    </h3>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Inspect vendor shipment and record GRN. Optionally issue directly to ordering department on this same request.</p>
                </div>
                <button id="close-receive-goods-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <form id="receive-goods-form" class="p-6 space-y-4 overflow-y-auto flex-1">
                <input type="hidden" id="receive-goods-po-id" value="${escapeHtml(req.id)}">

                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-emerald-50/60 dark:bg-emerald-950/20 p-3.5 rounded-lg border border-emerald-200/60 dark:border-emerald-900/40 text-xs">
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Purchase Order:</span>
                        <span class="font-bold text-gray-800 dark:text-gray-200">#${escapeHtml(req.id.substring(0, 8))}</span>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Vendor(s):</span>
                        <span class="font-bold text-gray-800 dark:text-gray-200 truncate block" title="${escapeHtml(req.supplier || 'Vendor')}">${escapeHtml(req.supplier || 'N/A')}</span>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Department:</span>
                        <span class="font-bold text-gray-800 dark:text-gray-200">${escapeHtml(req.department || 'Store')}</span>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Expected Date:</span>
                        <span class="font-bold text-gray-800 dark:text-gray-200">${escapeHtml(req.expectedDeliveryDate || 'N/A')}</span>
                    </div>
                </div>

                <div>
                    <div class="flex flex-wrap justify-between items-center gap-2 mb-2">
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300">
                            Shipment Line Items (Actual Delivered &amp; Price)
                        </label>
                        <div class="flex items-center gap-2">
                            ${assignedVendors.length > 1 ? `
                            <select id="receive-goods-vendor-filter" class="p-1 text-xs border border-purple-300 dark:border-purple-700 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                                <option value="">All Vendors (${assignedVendors.length})</option>
                                ${assignedVendors.map(v => `<option value="${escapeHtml(v.name.toLowerCase())}">${escapeHtml(v.name)} (${v.itemCount})</option>`).join('')}
                            </select>
                            ` : ''}
                            <button type="button" id="receive-goods-fill-remaining-btn" class="text-xs text-emerald-600 hover:text-emerald-800 dark:text-emerald-400 font-semibold underline">
                                Receive All Remaining
                            </button>
                        </div>
                    </div>
                    <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                        <table class="min-w-full text-sm">
                            <thead class="bg-gray-50 dark:bg-gray-750 text-xs text-gray-500 dark:text-gray-400 uppercase tracking-wider border-b border-gray-200 dark:border-gray-700">
                                <tr>
                                    <th class="py-2 px-2.5 text-left">Item</th>
                                    <th class="py-2 px-2 text-center">Ordered</th>
                                    <th class="py-2 px-2 text-center">Received</th>
                                    <th class="py-2 px-2 text-center">Remaining</th>
                                    <th class="py-2 px-2 text-center">Accept Good</th>
                                    <th class="py-2 px-2 text-center text-rose-600 dark:text-rose-400">Damaged / Short</th>
                                    <th class="py-2 px-2.5 text-right">Actual Price</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-gray-150 dark:divide-gray-700/60 bg-white dark:bg-gray-800">
                                ${itemsRowsHtml}
                            </tbody>
                        </table>
                    </div>
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                        <label for="receive-goods-store" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Receiving Store (GRN)
                        </label>
                        <input type="text" id="receive-goods-store" value="${escapeHtml(req.receivingStore || getHotelSettings().receivingStoreName || 'Central Store')}" placeholder="e.g. Central Store" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors">
                    </div>
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Delivery Note / Supplier Invoice #
                        </label>
                        <input type="text" id="receive-goods-invoice" placeholder="e.g. INV-9024 or DN-331" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors">
                    </div>
                    <div>
                        <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">
                            Storekeeper Inspection / Storage Notes
                        </label>
                        <input type="text" id="receive-goods-notes" placeholder="e.g. Inspected, standard condition, placed on Shelf A" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-emerald-500 focus:border-emerald-500 transition-colors">
                    </div>
                </div>

                ${isDirectEligible ? `
                <div class="p-3.5 bg-indigo-50 dark:bg-indigo-950/30 rounded-lg border border-indigo-200 dark:border-indigo-800 space-y-2">
                    <label class="flex items-start gap-2.5 text-xs text-indigo-950 dark:text-indigo-100 cursor-pointer">
                        <input type="checkbox" id="receive-goods-direct-issue" class="mt-0.5 rounded text-indigo-600 focus:ring-indigo-500" ${defaultDirectChecked ? 'checked' : ''}>
                        <span>
                            <strong class="block">Hand Over / Issue Directly to ${escapeHtml(req.department)} Upon Receipt (Finish Same Request)</strong>
                            <span class="text-indigo-800/80 dark:text-indigo-300">Logs Store Receipt (for GRN PDF) and immediately issues accepted items out to ${escapeHtml(req.department)} — requester does not need to order again.</span>
                        </span>
                    </label>
                    <div id="receive-goods-recipient-wrap" class="${defaultDirectChecked ? '' : 'hidden'} pl-6">
                        <label class="block text-[11px] font-semibold uppercase tracking-wider text-indigo-800 dark:text-indigo-300 mb-1">Issued To (Recipient / Dept Staff) *</label>
                        <input type="text" id="receive-goods-recipient" value="${escapeHtml(req.createdByEmail || req.department || '')}" ${defaultDirectChecked ? 'required' : ''} placeholder="e.g. Department staff / requester" class="w-full p-2 text-xs border border-indigo-300 dark:border-indigo-700 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                </div>
                ` : ''}

                <div class="p-3 bg-emerald-50 dark:bg-emerald-950/30 rounded-lg border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 flex items-start space-x-2">
                    <i class="fas fa-boxes mt-0.5"></i>
                    <div>
                        <strong>Storekeeper Action:</strong> Confirming receipt logs the supplier delivery and updates weighted average cost. You can print the GRN PDF immediately afterward.
                    </div>
                </div>

                <div class="flex justify-end space-x-3 pt-4 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-receive-goods-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">Cancel</button>
                    <button type="submit" class="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-md transition-colors shadow">Confirm Goods Receipt</button>
                </div>
            </form>
        </div>
    `;

    const vendorFilter = document.getElementById('receive-goods-vendor-filter');
    if (vendorFilter) {
        vendorFilter.addEventListener('change', () => {
            const target = vendorFilter.value;
            modal.querySelectorAll('.receive-goods-item-row').forEach(row => {
                const match = !target || row.dataset.vendor === target;
                row.classList.toggle('hidden', !match);
                const qtyInp = row.querySelector('.receive-goods-qty-input');
                if (row.dataset.notBought === '1') {
                    if (qtyInp) qtyInp.value = 0;
                    return;
                }
                if (qtyInp && !match) qtyInp.value = 0;
                else if (qtyInp && match) qtyInp.value = qtyInp.dataset.remaining || 0;
            });
        });
    }

    const directCb = document.getElementById('receive-goods-direct-issue');
    const recipWrap = document.getElementById('receive-goods-recipient-wrap');
    const recipInput = document.getElementById('receive-goods-recipient');
    if (directCb && recipWrap && recipInput) {
        directCb.addEventListener('change', () => {
            recipWrap.classList.toggle('hidden', !directCb.checked);
            recipInput.required = directCb.checked;
        });
    }

    // Hook up Fill Remaining button (fills only visible vendor rows)
    const fillRemBtn = document.getElementById('receive-goods-fill-remaining-btn');
    if (fillRemBtn) {
        fillRemBtn.addEventListener('click', () => {
            modal.querySelectorAll('.receive-goods-item-row:not(.hidden) .receive-goods-qty-input').forEach(input => {
                input.value = input.dataset.remaining || 0;
            });
        });
    }

    // Live price variance indicator while editing actual vendor prices
    modal.querySelectorAll('.receive-goods-price-input').forEach(inp => {
        inp.addEventListener('input', () => {
            const idx = inp.dataset.index;
            const prevBase = Number(inp.dataset.prevBasePrice || 0);
            const factor = Number(inp.dataset.factor || 1);
            const entered = Number(inp.value || 0);
            const hint = modal.querySelector(`.receive-price-delta-hint[data-index="${idx}"]`);
            if (!hint) return;
            const actualBase = factor > 0 ? (entered / factor) : entered;
            const delta = computePriceChangePct(prevBase, actualBase);
            if (delta !== null && Math.abs(delta) >= 5) {
                const cls = delta > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400';
                hint.innerHTML = `<div class="text-[10px] font-bold ${cls} text-right mt-0.5">${delta > 0 ? `+${delta}% vs last` : `${delta}% vs last`}</div>`;
            } else {
                hint.innerHTML = '';
            }
        });
    });

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-receive-goods-modal-btn').addEventListener('click', hideReceiveGoodsModal);
    document.getElementById('cancel-receive-goods-modal-btn').addEventListener('click', hideReceiveGoodsModal);
}

export function hideReceiveGoodsModal() {
    const modal = document.getElementById('receive-goods-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Modals — Flow C: Complete Service / Maintenance Order (JCC — ZERO Store Stock)
// ============================================================================

export function showCompleteServiceModal(req) {
    const modal = document.getElementById('complete-service-modal');
    if (!modal || !req) return;
    const cfg = getHotelSettings();
    const todayIso = getLocalDateIsoString();
    const currentTotal = getEffectiveRequestCost(req);

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-xl mx-4 max-h-[90vh] flex flex-col overflow-hidden">
            <div class="p-5 bg-indigo-700 text-white flex justify-between items-center">
                <div>
                    <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-tools"></i>Complete Service / Issue JCC</h3>
                    <p class="text-xs text-indigo-100 mt-0.5">${escapeHtml(getDisplayRequestRef(req))} — ${escapeHtml(req.serviceCategory || 'Service Order')} (No Store Stock Impact)</p>
                </div>
                <button type="button" id="close-complete-service-modal-btn" class="text-white/80 hover:text-white" aria-label="Close modal"><i class="fas fa-times text-lg"></i></button>
            </div>
            <form id="complete-service-form" class="p-5 space-y-3.5 overflow-y-auto flex-1 text-xs">
                <input type="hidden" id="svc-complete-id" value="${escapeHtml(req.id)}">
                <div class="p-3 rounded-lg bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div><span class="text-gray-500 block">Asset / Ref</span><strong class="text-gray-900 dark:text-gray-100">${escapeHtml(req.assetReference || 'N/A')}</strong></div>
                    <div><span class="text-gray-500 block">Vendor / Provider</span><strong class="text-gray-900 dark:text-gray-100">${escapeHtml(req.supplier || 'Vendor')}</strong></div>
                    <div><span class="text-gray-500 block">Service Type</span><strong class="text-gray-900 dark:text-gray-100">${escapeHtml(req.serviceType || 'Maintenance')}</strong></div>
                    <div><span class="text-gray-500 block">Quoted Total</span><strong class="text-indigo-700 dark:text-indigo-300">${money(currentTotal)}</strong></div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="svc-completion-date" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Completion Date *</label>
                        <input type="date" id="svc-completion-date" value="${escapeHtml(todayIso)}" required class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="svc-technician-name" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Technician / Company Rep *</label>
                        <input type="text" id="svc-technician-name" value="${escapeHtml(req.supplier || '')}" required placeholder="e.g. Dawit Bekele / Kone Tech" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                </div>
                <div>
                    <label for="svc-work-performed" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Work Performed / Summary *</label>
                    <textarea id="svc-work-performed" rows="3" required placeholder="e.g. Replaced TV power board & tested HDMI; or Renewed DSTV Premium package for 1 month..." class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100"></textarea>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="svc-actual-cost" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Final Invoice Amount (${escapeHtml(cfg.currency)}) *</label>
                        <input type="number" step="0.01" min="0" id="svc-actual-cost" value="${currentTotal.toFixed(2)}" required class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-right font-bold">
                    </div>
                    <div>
                        <label for="svc-invoice-ref" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Invoice / Receipt / Job Card #</label>
                        <input type="text" id="svc-invoice-ref" placeholder="e.g. INV-8841 or DSTV-TXN-22" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="svc-next-due" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Next Service / Subscription Renewal Date</label>
                        <input type="date" id="svc-next-due" value="${escapeHtml(req.nextServiceDue || '')}" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="svc-next-mileage" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Next Mileage / Meter (Optional)</label>
                        <input type="text" id="svc-next-mileage" placeholder="e.g. 55,000 km" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                </div>
                <div>
                    <label for="svc-warranty-note" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Warranty / Spare Parts Note (Optional)</label>
                    <input type="text" id="svc-warranty-note" placeholder="e.g. 3-month parts warranty; oil filter changed" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                </div>
                <div class="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-complete-service-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md font-bold shadow"><i class="fas fa-check-circle mr-1.5"></i>Sign Off &amp; Complete</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-complete-service-modal-btn')?.addEventListener('click', hideCompleteServiceModal);
    document.getElementById('cancel-complete-service-modal-btn')?.addEventListener('click', hideCompleteServiceModal);
}

export function hideCompleteServiceModal() {
    const modal = document.getElementById('complete-service-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Modals — Stock Movements / Audit History
// ============================================================================

export function showStockLogModal(filterItem = null) {
    const modal = document.getElementById('stock-log-modal');
    if (!modal) return;

    // Guard against DOM Event objects being passed if called directly as event listener
    const isValidItem = filterItem &&
        typeof filterItem === 'object' &&
        !(filterItem instanceof Event) &&
        (typeof filterItem.name === 'string' || typeof filterItem.id === 'string');

    const item = isValidItem ? filterItem : null;
    state.stockLogFilterItem = item;
    state.stockMovementsUiPage = 1;
    const isFiltered = !!item;
    const itemName = escapeHtml(item?.name || '');
    const title = isFiltered ? `Audit Trail: ${itemName}` : `Stock Movement & Usage Audit Trail`;
    const subtitle = isFiltered
        ? `Movement and adjustment history for <strong>${itemName}</strong> (Category: ${escapeHtml(item.category || 'General')} | Current Stock: <strong>${Number(item.stock ?? 0)} ${escapeHtml(item.unit || '')}</strong>).`
        : `Real-time log of all items received (Stock In), issued to departments (Stock Out), and inventory recount adjustments.`;

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-4xl transition-colors duration-300 overflow-hidden mx-4 max-h-[90vh] flex flex-col">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <div>
                    <h3 class="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                        <i class="fas fa-history mr-2 ${isFiltered ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-700 dark:text-slate-300'}"></i> ${title}
                    </h3>
                    <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">${subtitle}</p>
                </div>
                <button id="close-stock-log-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="p-4 overflow-y-auto flex-1 space-y-3">
                <div class="p-3 rounded-lg bg-gray-50 dark:bg-gray-750/70 border border-gray-200 dark:border-gray-700 flex flex-wrap items-end justify-between gap-2 text-xs">
                    <div class="flex flex-wrap items-end gap-2">
                        <div>
                            <label for="stock-log-from-date" class="block text-[11px] font-semibold text-gray-600 dark:text-gray-300 mb-1">From Date *</label>
                            <input type="date" id="stock-log-from-date" value="${escapeHtml(state.stockMovementsRangeFrom || '')}" class="p-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                        </div>
                        <div>
                            <label for="stock-log-to-date" class="block text-[11px] font-semibold text-gray-600 dark:text-gray-300 mb-1">To Date *</label>
                            <input type="date" id="stock-log-to-date" value="${escapeHtml(state.stockMovementsRangeTo || '')}" class="p-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                        </div>
                        <button type="button" id="load-stock-log-range-btn" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-semibold transition-colors">Load Range</button>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                        <button type="button" class="date-range-preset-btn px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-indigo-500 text-gray-700 dark:text-gray-200 font-medium" data-target="stock-log" data-preset="today">Today</button>
                        <button type="button" class="date-range-preset-btn px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-indigo-500 text-gray-700 dark:text-gray-200 font-medium" data-target="stock-log" data-preset="7d">Last 7 Days</button>
                        <button type="button" class="date-range-preset-btn px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-indigo-500 text-gray-700 dark:text-gray-200 font-medium" data-target="stock-log" data-preset="month">This Month</button>
                    </div>
                </div>
                <div id="stock-movements-table-container"></div>
                <div id="stock-movements-pagination" class="mt-3"></div>
            </div>
            <div class="p-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-750 flex justify-between items-center">
                <div>
                    ${isFiltered ? `
                        <button type="button" id="show-all-movements-btn" class="text-xs text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 font-semibold flex items-center">
                            <i class="fas fa-list-ul mr-1.5"></i> View Complete Store Movement Log
                        </button>
                    ` : ''}
                </div>
                <button type="button" id="close-stock-log-btn-bottom" class="px-5 py-2 bg-slate-700 hover:bg-slate-800 text-white text-sm font-medium rounded-md transition-colors shadow">Close</button>
            </div>
        </div>
    `;

    renderStockMovements(state.stockMovementsCache || []);

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    modal.classList.add('opacity-100');
    document.getElementById('close-stock-log-btn').addEventListener('click', hideStockLogModal);
    document.getElementById('close-stock-log-btn-bottom').addEventListener('click', hideStockLogModal);

    const showAllBtn = document.getElementById('show-all-movements-btn');
    if (showAllBtn) {
        showAllBtn.addEventListener('click', () => {
            showStockLogModal(null);
        });
    }
}

export function hideStockLogModal() {
    const modal = document.getElementById('stock-log-modal');
    if (!modal) return;
    state.stockLogFilterItem = null;
    modal.classList.remove('opacity-100');
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function renderStockMovements(movements) {
    const container = document.getElementById('stock-movements-table-container');
    if (!container) return;

    if (!state.stockMovementsRangeLoaded) {
        container.innerHTML = `
            <div class="text-center py-10 px-4 rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-800/40 text-gray-500 dark:text-gray-400">
                <i class="fas fa-calendar-alt text-3xl mb-2.5 text-indigo-500"></i>
                <p class="text-sm font-bold text-gray-800 dark:text-gray-100">Select a Date Range to View Stock Movements</p>
                <p class="text-xs max-w-md mx-auto mt-1">Movement history is loaded only for your selected dates to avoid extra Firestore Spark plan reads.</p>
                <div class="flex flex-wrap justify-center gap-2 mt-4">
                    <button type="button" class="date-range-preset-btn px-3 py-1.5 rounded bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm" data-target="stock-log" data-preset="7d">Last 7 Days</button>
                    <button type="button" class="date-range-preset-btn px-3 py-1.5 rounded bg-white dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-100 text-xs font-semibold" data-target="stock-log" data-preset="month">This Month</button>
                </div>
            </div>
        `;
        const pagEl = document.getElementById('stock-movements-pagination');
        if (pagEl) pagEl.innerHTML = '';
        return;
    }

    let displayMovements = movements || state.stockMovementsCache || [];
    if (state.stockLogFilterItem) {
        const filterId = state.stockLogFilterItem.id;
        const filterLcName = (state.stockLogFilterItem.name || '').trim().toLowerCase();
        displayMovements = displayMovements.filter(m => {
            const matchesId = filterId && m.itemId === filterId;
            const matchesName = filterLcName && m.itemName && m.itemName.trim().toLowerCase() === filterLcName;
            return matchesId || matchesName;
        });
    }

    if (!displayMovements || displayMovements.length === 0) {
        container.innerHTML = `
            <div class="text-center py-12 text-gray-500 dark:text-gray-400">
                <i class="fas fa-dolly-flatbed text-4xl mb-3 text-gray-300 dark:text-gray-600"></i>
                <p class="text-sm font-medium">No stock movements found between ${escapeHtml(state.stockMovementsRangeFrom)} and ${escapeHtml(state.stockMovementsRangeTo)}.</p>
                <p class="text-xs text-gray-400 mt-1">Try selecting a wider From / To Date range above.</p>
            </div>
        `;
        renderTablePaginationBar('stock-movements-pagination', {
            page: 1,
            pageSize: state.stockMovementsUiPageSize,
            totalItems: 0,
            tableKey: 'movements',
            hasMoreCloud: false
        });
        return;
    }

    const pageSize = state.stockMovementsUiPageSize || 50;
    const totalPages = Math.max(1, Math.ceil(displayMovements.length / pageSize));
    state.stockMovementsUiPage = Math.min(Math.max(1, state.stockMovementsUiPage || 1), totalPages);
    const startIdx = (state.stockMovementsUiPage - 1) * pageSize;
    const pageRows = displayMovements.slice(startIdx, startIdx + pageSize);

    container.innerHTML = `
        <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-sm">
            <thead class="bg-gray-50 dark:bg-gray-700/60">
                <tr>
                    <th class="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Date & Time</th>
                    <th class="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Item</th>
                    <th class="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Movement</th>
                    <th class="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Stock Level</th>
                    <th class="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Department / Staff</th>
                    <th class="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Reason / Purpose</th>
                    <th class="px-4 py-3 text-left text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Authorized By</th>
                </tr>
            </thead>
            <tbody class="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-800">
                ${pageRows.map(m => {
                    const dateStr = m.timestamp?.toDate ? m.timestamp.toDate().toLocaleString() : 'Just now';
                    const isOut = m.type === 'OUT';
                    const badge = isOut
                        ? `<span class="px-2.5 py-1 text-xs font-bold rounded-full bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200 inline-flex items-center"><i class="fas fa-arrow-down mr-1"></i> -${m.quantity} OUT</span>`
                        : `<span class="px-2.5 py-1 text-xs font-bold rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200 inline-flex items-center"><i class="fas fa-arrow-up mr-1"></i> +${m.quantity} IN</span>`;

                    const stockChange = typeof m.previousStock === 'number' && typeof m.newStock === 'number'
                        ? `<span class="text-xs text-gray-500 dark:text-gray-400">${m.previousStock} ➔ <b class="${isOut ? 'text-amber-600' : 'text-emerald-600'}">${m.newStock}</b></span>`
                        : `<span class="text-xs text-gray-400">N/A</span>`;

                    return `
                        <tr class="hover:bg-gray-50 dark:hover:bg-gray-750 transition-colors">
                            <td class="px-4 py-3 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">${escapeHtml(dateStr)}</td>
                            <td class="px-4 py-3 whitespace-nowrap font-medium text-gray-900 dark:text-gray-100">
                                ${escapeHtml(m.itemName)}
                                <div class="text-[11px] text-gray-400 font-normal">${escapeHtml(m.category || '')}</div>
                            </td>
                            <td class="px-4 py-3 whitespace-nowrap">${badge}</td>
                            <td class="px-4 py-3 whitespace-nowrap">${stockChange}</td>
                            <td class="px-4 py-3 whitespace-nowrap">
                                <div class="font-medium text-gray-800 dark:text-gray-200">${escapeHtml(m.department || 'N/A')}</div>
                                <div class="text-xs text-gray-500 dark:text-gray-400">${escapeHtml(m.recipient || '')}</div>
                            </td>
                            <td class="px-4 py-3 text-xs text-gray-600 dark:text-gray-300 max-w-xs truncate" title="${escapeHtml(m.reason || '')}">
                                ${escapeHtml(m.reason || 'N/A')}
                            </td>
                            <td class="px-4 py-3 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">
                                ${escapeHtml(m.issuedByEmail || 'N/A')}
                            </td>
                        </tr>
                    `;
                }).join('')}
            </tbody>
        </table>
    `;
    renderTablePaginationBar('stock-movements-pagination', {
        page: state.stockMovementsUiPage,
        pageSize,
        totalItems: displayMovements.length,
        tableKey: 'movements',
        hasMoreCloud: false
    });
}

// ============================================================================
// Modals — Confirmation
// ============================================================================

export function showConfirmModal(message, onConfirm) {
    const modal = document.getElementById('confirm-modal');
    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 dark:text-gray-100 rounded-xl shadow-xl w-full max-w-sm mx-4 max-h-[92vh] overflow-y-auto transition-colors duration-300">
            <div class="p-5 sm:p-6 text-center">
                <p id="confirm-message" class="mb-4 text-sm sm:text-base whitespace-pre-line text-left">${escapeHtml(message)}</p>
                <div class="flex flex-wrap justify-center gap-3">
                    <button id="confirm-cancel-btn" class="px-5 py-2 border rounded-md text-gray-700 hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700 transition-colors">Cancel</button>
                    <button id="confirm-ok-btn" class="px-5 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 transition-colors">Confirm</button>
                </div>
            </div>
        </div>
    `;
    state.confirmCallback = onConfirm;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('confirm-cancel-btn').addEventListener('click', hideConfirmModal);
    document.getElementById('confirm-ok-btn').addEventListener('click', () => {
        if (state.confirmCallback) state.confirmCallback();
        hideConfirmModal();
    });
}

export function hideConfirmModal() {
    const modal = document.getElementById('confirm-modal');
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
    state.confirmCallback = null;
}

// ============================================================================
// Modals — Request Details
// ============================================================================

export function showRequestDetailsModal(req) {
    const modal = document.getElementById('request-details-modal');
    const isSvc = isServiceRequest(req);
    const isPO = isPurchaseRequest(req);
    const isExt = isPO || isSvc;
    const effectiveTotal = getEffectiveRequestCost(req);
    const origEstimate = req.estimatedTotalCost !== undefined && req.estimatedTotalCost !== null
        ? Number(req.estimatedTotalCost)
        : Number(req.totalCost || 0);
    const hasPriceVariance = Math.abs(effectiveTotal - origEstimate) > 0.01;
    const vendors = isExt ? extractRequestVendors(req) : [];

    const typeBadge = isSvc
        ? '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700"><i class="fas fa-tools mr-1"></i>Service / Maintenance (Flow C)</span>'
        : (isPO
            ? '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700"><i class="fas fa-truck-loading mr-1"></i>Purchase Order (Stock In)</span>'
            : '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 border border-blue-300 dark:border-blue-700"><i class="fas fa-hand-holding-box mr-1"></i>Department Requisition (Stock Out)</span>');

    const itemsRows = (req.items || []).map(i => {
        const isNotBought = Boolean(i.notPurchased);
        const origQty = Number(i.originalRequestedQuantity ?? i.quantity ?? 0);
        const dmgNote = Number(i.damagedQuantity || 0) > 0 ? ` (${i.damagedQuantity} dmg)` : '';
        const issuedNote = isPO && Number(i.issuedQuantity || 0) > 0 ? ` • Issued: ${i.issuedQuantity}` : '';
        const progressText = isNotBought
            ? 'Not Bought (Skipped)'
            : (isSvc
                ? (req.status === 'Completed' ? 'Completed' : (req.status === 'Ordered' ? 'In Progress' : req.status))
                : (isPO
                    ? `Recv: ${i.receivedQuantity || 0} / ${i.quantity}${dmgNote}${issuedNote}`
                    : `Issued: ${i.issuedQuantity || 0} / ${i.quantity}`));
        const activePrice = Number((isExt && i.actualPrice > 0) ? i.actualPrice : (i.price || 0));
        const isUnknownPrice = Boolean(i.priceUnknown) && activePrice <= 0;
        const estPrice = i.estimatedPrice !== undefined && i.estimatedPrice !== null ? Number(i.estimatedPrice) : null;
        const estSubHtml = (!isNotBought && estPrice !== null && Math.abs(estPrice - activePrice) > 0.01)
            ? `<div class="text-[10px] text-gray-400 line-through">${money(estPrice)}</div>`
            : '';
        const vendorLine = !isNotBought && isExt && i.supplier
            ? `<div class="text-[10px] text-purple-700 dark:text-purple-300 font-semibold">${escapeHtml(i.supplier)}</div>`
            : '';
        const codeTag = i.itemCode ? `<span class="font-mono text-[10px] text-gray-400 mr-1">[${escapeHtml(i.itemCode)}]</span>` : '';
        const specLine = i.specification
            ? `<div class="text-[10px] text-gray-500 dark:text-gray-400 italic">${escapeHtml(i.specification)}</div>`
            : '';
        return `
            <tr class="border-b border-gray-150 dark:border-gray-700/60 text-xs ${isNotBought ? 'opacity-60 bg-gray-50 dark:bg-gray-800/50' : ''}">
                <td class="py-2 px-3 font-medium text-gray-900 dark:text-gray-100">${codeTag}${isNotBought ? `<span class="line-through text-gray-500">${escapeHtml(i.name)}</span> <span class="ml-1 px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200 text-[9px] font-bold uppercase">Not Bought</span>` : escapeHtml(i.name)}${specLine}${vendorLine}</td>
                <td class="py-2 px-3 text-center text-gray-700 dark:text-gray-300">${isNotBought ? `0 / ${origQty} ${escapeHtml(i.originalUnit || i.unit || '')}` : `${Number(i.quantity || 0)} ${escapeHtml(i.unit || '')}`}</td>
                <td class="py-2 px-3 text-right text-gray-600 dark:text-gray-400">${isUnknownPrice ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 text-[10px] font-bold">Quote TBD</span>' : (isNotBought ? `<span class="text-gray-400">${money(activePrice)}</span>` : `${estSubHtml}${money(activePrice)}`)}</td>
                <td class="py-2 px-3 text-right font-semibold text-gray-800 dark:text-gray-200">${isNotBought ? money(0) : (isUnknownPrice ? '<span class="text-amber-700 dark:text-amber-300">TBD</span>' : money(activePrice * (i.quantity || 0)))}</td>
                <td class="py-2 px-3 text-center font-semibold ${isNotBought ? 'text-rose-600 dark:text-rose-400' : 'text-slate-700 dark:text-slate-300'}">${escapeHtml(progressText)}</td>
            </tr>
        `;
    }).join('');

    const rejectedItemsBox = Array.isArray(req.rejectedItems) && req.rejectedItems.length > 0
        ? `<div class="bg-rose-50/80 dark:bg-rose-950/30 p-3 rounded-lg border border-rose-200 dark:border-rose-800 text-xs space-y-1">
               <div class="font-bold text-rose-900 dark:text-rose-200 flex items-center"><i class="fas fa-ban mr-1.5"></i>Pinned-Out / Rejected Items (${req.rejectedItems.length}):</div>
               <ul class="list-disc pl-5 text-rose-800 dark:text-rose-300 space-y-0.5">
                   ${req.rejectedItems.map(r => `<li><strong>${escapeHtml(r.name)}</strong> (${Number(r.quantity || 0)} ${escapeHtml(r.unit || '')})${r.rejectedReason ? ` — <em>${escapeHtml(r.rejectedReason)}</em>` : ''}</li>`).join('')}
               </ul>
           </div>`
        : '';

    const hasFinBreakdown = Number(req.taxRate || 0) > 0 || Number(req.discountAmount || 0) > 0 || hasPriceVariance;
    const grnBtnHtml = (isPO && ['Partially Received', 'Received', 'Partially Issued', 'Issued'].includes(req.status))
        ? `<button type="button" class="download-grn-pdf-btn px-3 py-2 border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-200 rounded text-xs font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}" title="Store Goods Receiving Note (GRN)">
               <i class="fas fa-clipboard-check mr-1"></i>GRN
           </button>`
        : '';
    const officialVoucherBtnsHtml = isSvc
        ? `<button type="button" class="download-wo-pdf-btn px-3 py-2 border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 text-indigo-800 dark:text-indigo-200 rounded text-xs font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}" title="Work Order Voucher (WO)">
               <i class="fas fa-tools mr-1"></i>WO PDF
           </button>
           ${req.status === 'Completed' ? `
           <button type="button" class="download-jcc-pdf-btn px-3 py-2 border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-200 rounded text-xs font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}" title="Job Completion Certificate (JCC)">
               <i class="fas fa-certificate mr-1"></i>JCC PDF
           </button>` : ''}`
        : (isPO
            ? `<button type="button" class="download-pr-pdf-btn px-3 py-2 border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 text-amber-800 dark:text-amber-200 rounded text-xs font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}" title="Purchase Requisition Voucher (PR)">
                   <i class="fas fa-file-alt mr-1"></i>PR PDF
               </button>
               ${!['Pending', 'Rejected', 'Cancelled'].includes(req.status) ? `
               <button type="button" class="download-po-pdf-btn px-3 py-2 border border-slate-300 dark:border-slate-600 bg-white dark:bg-gray-700 hover:bg-gray-100 dark:hover:bg-gray-600 text-slate-700 dark:text-gray-200 rounded text-xs font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}" title="Official Purchase Order Voucher (PO)">
                   <i class="fas fa-file-invoice mr-1"></i>PO PDF
               </button>` : ''}`
            : `<button type="button" class="download-srv-pdf-btn px-3 py-2 border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 hover:bg-blue-100 text-blue-800 dark:text-blue-200 rounded text-xs font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}" title="Store Requisition Voucher (SRV)">
                   <i class="fas fa-file-alt mr-1"></i>SRV PDF
               </button>
               ${['Partially Issued', 'Issued'].includes(req.status) ? `
               <button type="button" class="download-siv-pdf-btn px-3 py-2 border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 text-emerald-800 dark:text-emerald-200 rounded text-xs font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}" title="Store Issue Voucher (SIV)">
                   <i class="fas fa-dolly mr-1"></i>SIV PDF
               </button>` : ''}`);

    const amendmentsList = Array.isArray(req.amendments) && req.amendments.length > 0
        ? `<div class="bg-amber-50/70 dark:bg-amber-950/20 p-3 rounded-lg border border-amber-200 dark:border-amber-800 text-xs space-y-1">
               <div class="font-bold text-amber-900 dark:text-amber-200 flex items-center"><i class="fas fa-edit mr-1.5"></i>Price Amendment History:</div>
               ${req.amendments.map(a => `
                   <div class="text-gray-700 dark:text-gray-300">
                       <strong>${escapeHtml(a.byEmail || a.byRole || 'Purchasing')}</strong>: ${money(a.fromTotal || 0)} &rarr; <strong>${money(a.toTotal || 0)}</strong>
                       ${a.reason ? ` — <em>"${escapeHtml(a.reason)}"</em>` : ''}
                   </div>
               `).join('')}
           </div>`
        : '';

    const hasUnissuedDelivered = isPO && ['Partially Received', 'Received', 'Partially Issued'].includes(req.status) &&
        (req.items || []).some(it => Number(it.receivedQuantity || 0) > (Number(it.issuedQuantity || 0) + 0.0001));

    const showApBox = isApTrackablePO(req);
    const paySummary = showApBox ? computePaymentSummary(req) : null;
    const canManagePayments = showApBox && hasPermission(state.userRole, 'manage_payments');
    const canRecordRtv = isPO && ['Partially Received', 'Received', 'Partially Issued', 'Issued'].includes(req.status) &&
        hasPermission(state.userRole, 'manage_rtv') &&
        (req.items || []).some(it => Number(it.receivedQuantity || 0) > Number(it.returnedQuantity || 0));
    const canRecordRsn = !isSvc && ['Partially Issued', 'Issued'].includes(req.status) &&
        hasPermission(state.userRole, 'issue_store_stock') &&
        (req.items || []).some(it => Number(it.issuedQuantity || 0) > Number(it.returnedToStoreQuantity || 0));
    const rsnBox = Array.isArray(req.rsnHistory) && req.rsnHistory.length > 0 ? `
        <div class="bg-teal-50/70 dark:bg-teal-950/25 p-3 rounded-lg border border-teal-200 dark:border-teal-800 text-xs space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="font-bold text-teal-900 dark:text-teal-200"><i class="fas fa-undo mr-1.5"></i>Returns to Store (RSN) — Credited: ${money(req.returnedToStoreTotal || 0)}</div>
                <button type="button" class="download-rsn-pdf-btn px-2.5 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded text-[11px] font-semibold" data-id="${escapeHtml(req.id)}"><i class="fas fa-file-pdf mr-1"></i>RSN PDF</button>
            </div>
            ${req.rsnHistory.map(r => `<div class="text-[11px] text-teal-900/90 dark:text-teal-200"><strong>${escapeHtml(r.rsnNo || 'RSN')}</strong> (${escapeHtml(r.date || '')}): ${escapeHtml(r.summary || '')} — <strong>-${money(r.returnValue || 0)}</strong>${r.reason ? ` <em>("${escapeHtml(r.reason)}")</em>` : ''}</div>`).join('')}
        </div>` : '';
    const canAddAttachment = isExt && hasPermission(state.userRole, 'upload_attachments');

    const apPaymentBox = showApBox ? `
        <div class="bg-slate-50 dark:bg-gray-750 p-3.5 rounded-lg border border-slate-200 dark:border-gray-700 text-xs space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2 font-bold text-slate-800 dark:text-gray-100">
                    <i class="fas fa-wallet text-teal-600 dark:text-teal-400"></i>
                    <span>Accounts Payable / Supplier Payment</span>
                    ${buildCreditBadgeHtml(req, paySummary)}
                    ${buildApBadgeHtml(paySummary)}
                </div>
                ${canManagePayments && paySummary.balanceDue > 0.009 ? `<button type="button" class="modal-detail-action-payment-btn px-2.5 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded text-[11px] font-semibold transition-colors"><i class="fas fa-money-bill-wave mr-1"></i>Record Payment</button>` : ''}
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div><span class="text-gray-500 block">Net Payable</span><strong>${money(paySummary.netPayable)}</strong>${paySummary.whtAmount > 0 ? `<span class="block text-[10px] text-teal-700 dark:text-teal-300">-${money(paySummary.whtAmount)} WHT (${paySummary.whtRate}%)</span>` : ''}${paySummary.creditNoteTotal > 0 ? `<span class="block text-[10px] text-rose-600">-${money(paySummary.creditNoteTotal)} RTV</span>` : ''}</div>
                <div><span class="text-gray-500 block">Paid</span><strong class="text-emerald-700 dark:text-emerald-400">${money(paySummary.paidAmount)}</strong></div>
                <div><span class="text-gray-500 block">Balance Due</span><strong class="${paySummary.balanceDue > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700'}">${money(paySummary.balanceDue)}</strong></div>
                <div><span class="text-gray-500 block">Due Date</span><strong class="${paySummary.isOverdue ? 'text-rose-600' : ''}">${escapeHtml(paySummary.dueDate || 'N/A')}</strong></div>
            </div>
            ${Array.isArray(req.paymentHistory) && req.paymentHistory.length > 0 ? `
                <div class="pt-1.5 border-t border-slate-200 dark:border-gray-600 space-y-1">
                    ${req.paymentHistory.map(p => `<div class="flex flex-wrap justify-between gap-2 text-[11px] text-gray-600 dark:text-gray-300"><span><strong>${escapeHtml(p.date || '')}</strong> &bull; ${escapeHtml(p.method || 'Payment')}${p.reference ? ` (${escapeHtml(p.reference)})` : ''} — ${escapeHtml(p.recordedByEmail || '')}</span><strong class="text-emerald-700 dark:text-emerald-400">${money(p.amount || 0)}</strong></div>`).join('')}
                </div>
            ` : ''}
        </div>` : '';

    const rfqEval = isExt ? evaluateRfqCompliance(req, getHotelSettings().rfqThresholdAmount) : null;
    const canManageRfq = isExt && (hasPermission(state.userRole, 'place_purchase_orders') || hasPermission(state.userRole, 'approve_requests'));
    const rfqQuotesList = Array.isArray(req.rfqQuotes) ? req.rfqQuotes.filter(q => q && String(q.vendorName || '').trim()) : [];
    const rfqBox = isExt && (rfqQuotesList.length > 0 || rfqEval?.required || canManageRfq) ? `
        <div class="bg-sky-50/70 dark:bg-sky-950/25 p-3 rounded-lg border ${rfqEval?.required && !rfqEval?.isCompliant ? 'border-amber-400 dark:border-amber-600' : 'border-sky-200 dark:border-sky-800'} text-xs space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="font-bold text-sky-900 dark:text-sky-200 flex flex-wrap items-center gap-1.5">
                    <i class="fas fa-balance-scale text-sky-600 dark:text-sky-400"></i>
                    <span>3-Quote Vendor Comparison / RFQ (${rfqQuotesList.length})</span>
                    ${rfqEval?.required && !rfqEval?.isCompliant ? `<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 text-[10px] font-bold">Required (&ge; ${money(rfqEval.threshold)})</span>` : (rfqQuotesList.length >= 2 ? `<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 text-[10px] font-bold">Compliant</span>` : '')}
                </div>
                <div class="flex items-center gap-1.5">
                    ${rfqQuotesList.length > 0 ? `<button type="button" class="download-rfq-pdf-btn px-2.5 py-1 bg-white dark:bg-gray-700 border border-sky-300 dark:border-sky-700 text-sky-800 dark:text-sky-200 hover:bg-sky-100 rounded text-[11px] font-semibold" data-id="${escapeHtml(req.id)}"><i class="fas fa-file-pdf mr-1"></i>Bid PDF</button>` : ''}
                    ${canManageRfq ? `<button type="button" class="open-rfq-modal-btn px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white rounded text-[11px] font-semibold" data-id="${escapeHtml(req.id)}"><i class="fas fa-edit mr-1"></i>${rfqQuotesList.length > 0 ? 'Edit Quotes' : 'Add Quotes'}</button>` : ''}
                </div>
            </div>
            ${rfqQuotesList.length === 0 ? `<p class="text-[11px] text-gray-500">No vendor quotes recorded yet.${rfqEval?.required ? ' At least 2 competing quotes are recommended above threshold.' : ''}</p>` : `
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-1">
                    ${rfqQuotesList.map(q => `<div class="p-2 rounded border ${q.selected ? 'border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30 dark:border-emerald-700' : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800'} text-[11px]">
                        <div class="font-bold flex items-center justify-between gap-1"><span class="truncate">${escapeHtml(q.vendorName)}</span>${q.selected ? '<span class="px-1 py-0.5 rounded bg-emerald-600 text-white text-[9px]">WINNER</span>' : ''}</div>
                        <div class="font-extrabold text-gray-900 dark:text-gray-100">${money(q.totalPrice || 0)}</div>
                        <div class="text-[10px] text-gray-500">${escapeHtml(q.deliveryDays || '—')}d delivery &bull; ${escapeHtml(normalizePaymentTerm(q.paymentTerms || ''))}</div>
                    </div>`).join('')}
                </div>
                ${req.rfqJustification ? `<div class="text-[11px] text-gray-600 dark:text-gray-300"><strong>Selection Reason:</strong> ${escapeHtml(req.rfqJustification)}</div>` : ''}
            `}
        </div>` : '';

    const rtvBox = Array.isArray(req.rtvHistory) && req.rtvHistory.length > 0 ? `
        <div class="bg-rose-50/70 dark:bg-rose-950/25 p-3 rounded-lg border border-rose-200 dark:border-rose-800 text-xs space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="font-bold text-rose-900 dark:text-rose-200"><i class="fas fa-undo-alt mr-1.5"></i>Returns to Vendor / Credit Notes (${money(req.creditNoteTotal || 0)})</div>
                <button type="button" class="download-rtv-pdf-btn px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white rounded text-[11px] font-semibold" data-id="${escapeHtml(req.id)}"><i class="fas fa-file-pdf mr-1"></i>Credit Note PDF</button>
            </div>
            ${req.rtvHistory.map(r => `<div class="text-[11px] text-rose-900/90 dark:text-rose-200"><strong>${escapeHtml(r.creditNoteNo || 'RTV')}</strong> (${escapeHtml(r.date || '')}): ${escapeHtml(r.summary || '')} — <strong>-${money(r.creditAmount || 0)}</strong>${r.reason ? ` <em>("${escapeHtml(r.reason)}")</em>` : ''}</div>`).join('')}
        </div>` : '';

    const safeAttachments = Array.isArray(req.attachments)
        ? req.attachments.filter(a => validateSafeAttachmentUrl(a?.url).valid)
        : [];
    const attachmentsBox = (isExt && (safeAttachments.length > 0 || canAddAttachment)) ? `
        <div class="bg-indigo-50/60 dark:bg-indigo-950/20 p-3 rounded-lg border border-indigo-200 dark:border-indigo-800/60 text-xs space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="font-bold text-indigo-900 dark:text-indigo-200"><i class="fas fa-paperclip mr-1.5"></i>Invoices, Receipts &amp; Quotes (${safeAttachments.length})</div>
                ${canAddAttachment ? `<button type="button" class="modal-detail-action-attach-btn px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-[11px] font-semibold"><i class="fas fa-cloud-upload-alt mr-1"></i>Upload / Attach</button>` : ''}
            </div>
            ${safeAttachments.length === 0 ? `<p class="text-[11px] text-gray-500">No attachments added yet. Upload a PDF/image to Cloudinary or paste an https:// link.</p>` : `
                <ul class="space-y-1">
                    ${safeAttachments.map(a => `<li class="flex items-center justify-between gap-2 text-[11px]"><a href="${escapeHtml(a.url)}" target="_blank" rel="noopener noreferrer" class="text-indigo-700 dark:text-indigo-300 hover:underline font-semibold truncate"><i class="fas ${a.source === 'cloudinary' ? 'fa-file-pdf' : 'fa-external-link-alt'} mr-1 text-[10px]"></i>${escapeHtml(a.label || a.type || 'Document')}</a><span class="text-gray-400 shrink-0">${escapeHtml(a.type || 'Doc')}${a.source === 'cloudinary' ? ' &bull; Cloud' : ''}</span></li>`).join('')}
                </ul>
            `}
        </div>` : '';

    let actionBtnHtml = '';
    if (!isExt && (req.status === 'Approved' || req.status === 'Partially Issued') && hasPermission(state.userRole, 'issue_store_stock')) {
        actionBtnHtml = `<button type="button" class="modal-detail-action-issue-btn px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-sm font-semibold transition-colors shadow flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-hand-holding-box mr-1.5"></i>Issue Items</button>`;
    } else if (isExt && req.status === 'Approved' && hasPermission(state.userRole, 'place_purchase_orders')) {
        actionBtnHtml = `<button type="button" class="modal-detail-action-order-btn px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white rounded text-sm font-semibold transition-colors shadow flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-shopping-cart mr-1.5"></i>${isSvc ? 'Assign Provider & Order' : 'Place / Amend Order'}</button>`;
    } else if (isSvc && req.status === 'Ordered' && (req.createdBy === state.userId || hasPermission(state.userRole, 'complete_service_orders'))) {
        actionBtnHtml = `<button type="button" class="complete-service-btn px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-sm font-semibold transition-colors shadow flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-check-circle mr-1.5"></i>Complete Service / JCC</button>`;
    } else if (isPO && (req.status === 'Ordered' || req.status === 'Partially Received') && hasPermission(state.userRole, 'receive_po_goods')) {
        actionBtnHtml = `<button type="button" class="modal-detail-action-receive-btn px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-sm font-semibold transition-colors shadow flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-truck-loading mr-1.5"></i>Receive Goods</button>`;
    } else if (hasUnissuedDelivered && hasPermission(state.userRole, 'issue_store_stock') && req.department !== 'Store' && req.department !== 'Purchasing') {
        actionBtnHtml = `<button type="button" class="modal-detail-action-issue-btn px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-sm font-semibold transition-colors shadow flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-hand-holding-box mr-1.5"></i>Issue to ${escapeHtml(req.department)}</button>`;
    } else if (req.status === 'Qty Consent Pending' && (req.createdBy === state.userId || hasPermission(state.userRole, 'override_qty_consent'))) {
        actionBtnHtml = `
            <button type="button" class="accept-qty-shortage-btn px-4 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded text-sm font-semibold transition-colors shadow flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-check mr-1.5"></i>Accept Reduced Qty</button>
            <button type="button" class="decline-qty-shortage-btn px-4 py-2 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded text-sm font-semibold transition-colors flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-pause mr-1.5"></i>Hold (Full Qty)</button>
            ${(req.createdBy === state.userId || hasPermission(state.userRole, 'cancel_any_request')) ? `<button type="button" class="cancel-request-btn px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded text-sm font-semibold transition-colors shadow flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-ban mr-1.5"></i>Cancel</button>` : ''}
        `;
    } else if (req.status === 'Pending' && (req.createdBy === state.userId || hasPermission(state.userRole, 'cancel_any_request'))) {
        actionBtnHtml = `<button type="button" class="cancel-request-btn px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded text-sm font-semibold transition-colors shadow flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-ban mr-1.5"></i>Cancel Request</button>`;
    }

    const totalCostLabel = (req.hasUnquotedItems && effectiveTotal <= 0)
        ? '<span class="text-amber-700 dark:text-amber-300 font-bold">Quote TBD</span>'
        : money(effectiveTotal);

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-2xl transition-colors duration-300 relative overflow-hidden sm:mx-4 max-h-[90vh] flex flex-col">
            <div class="p-4 sm:p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-start gap-2 bg-gray-50 dark:bg-gray-750 shrink-0">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                    <h3 class="text-base sm:text-lg font-bold text-gray-800 dark:text-gray-100 break-words">Request ${escapeHtml(getDisplayRequestRef(req))}</h3>
                    ${typeBadge}
                    ${buildCreditBadgeHtml(req, paySummary)}
                    ${req.archived === true ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200">ARCHIVED</span>' : ''}
                </div>
                <button type="button" id="close-request-details-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors p-2 -mr-1 shrink-0 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg" aria-label="Close details modal"><i class="fas fa-times text-lg"></i></button>
            </div>
            <div class="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
                ${req._qrVerified ? `
                <div class="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border-2 border-emerald-400 dark:border-emerald-700 text-xs text-emerald-950 dark:text-emerald-100 flex items-start gap-2.5">
                    <i class="fas fa-check-circle text-emerald-600 dark:text-emerald-400 text-base mt-0.5 shrink-0"></i>
                    <div>
                        <div class="font-bold">Verified Authentic Live Record (${escapeHtml(req._qrScannedCode || getDisplayRequestRef(req))})</div>
                        <div class="text-[11px] opacity-90">Compare the paper voucher's <strong>Status</strong>, <strong>Vendor</strong>, and <strong>Total Cost</strong> below against this live database record to confirm it has not been altered or cancelled.</div>
                    </div>
                </div>` : ''}
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-gray-50 dark:bg-gray-750 p-3.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs">
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Department</span>
                        <span class="font-bold text-gray-900 dark:text-gray-100">${escapeHtml(req.department)}</span>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Status</span>
                        <div class="mt-0.5">${getStatusBadge(req.status)}</div>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">Priority</span>
                        <span class="font-bold text-gray-900 dark:text-gray-100">${escapeHtml(req.priority)}</span>
                    </div>
                    <div>
                        <span class="text-gray-500 dark:text-gray-400 block">${hasPriceVariance ? 'Final / Actual Total' : 'Total Cost'}</span>
                        <span class="font-extrabold text-gray-900 dark:text-gray-100">${totalCostLabel}</span>
                        ${hasPriceVariance ? `<span class="block text-[10px] text-gray-400 line-through">Est: ${money(origEstimate)}</span>` : ''}
                    </div>
                </div>

                <div class="text-xs space-y-1 text-gray-600 dark:text-gray-300">
                    <div><span class="font-semibold text-gray-800 dark:text-gray-200">Requested By:</span> ${escapeHtml(req.createdByEmail || 'N/A')}</div>
                    <div><span class="font-semibold text-gray-800 dark:text-gray-200">Required By Date:</span> ${escapeHtml(req.requiredBy || 'N/A')}</div>
                    ${req.createdAt?.toDate ? `<div><span class="font-semibold text-gray-800 dark:text-gray-200">Created:</span> ${escapeHtml(req.createdAt.toDate().toLocaleString())}</div>` : ''}
                    ${req.processedByEmail ? `<div><span class="font-semibold text-gray-800 dark:text-gray-200">Reviewed By:</span> ${escapeHtml(req.processedByEmail)} (${escapeHtml(req.processedByRole || 'Approver')})</div>` : ''}
                    ${req.lastIssuedRecipient ? `<div><span class="font-semibold text-gray-800 dark:text-gray-200">Issued To:</span> ${escapeHtml(req.lastIssuedRecipient)}</div>` : ''}
                    ${req.purpose ? `<div><span class="font-semibold text-gray-800 dark:text-gray-200">Purpose:</span> ${escapeHtml(req.purpose)}</div>` : ''}
                    <div><span class="font-semibold text-gray-800 dark:text-gray-200">Notes:</span> ${escapeHtml(req.notes || 'None')}</div>
                </div>

                ${isSvc ? `
                    <div class="bg-indigo-50/70 dark:bg-indigo-950/25 p-3 rounded-lg border border-indigo-200 dark:border-indigo-800 text-xs space-y-1">
                        <div class="font-bold text-indigo-900 dark:text-indigo-200"><i class="fas fa-tools mr-1.5"></i>Service / Maintenance Asset Details</div>
                        <div><span class="font-semibold">Category:</span> ${escapeHtml(req.serviceCategory || 'N/A')} &nbsp;|&nbsp; <span class="font-semibold">Type:</span> ${escapeHtml(req.serviceType || 'N/A')}</div>
                        <div><span class="font-semibold">Asset / Ref:</span> ${escapeHtml(req.assetReference || 'N/A')}${req.currentMileage ? ` &nbsp;|&nbsp; <span class="font-semibold">Meter:</span> ${escapeHtml(req.currentMileage)}` : ''}</div>
                        ${req.nextServiceDue ? `<div><span class="font-semibold">Next Service / Renewal Due:</span> <strong>${escapeHtml(req.nextServiceDue)}</strong>${req.nextMileage ? ` (${escapeHtml(req.nextMileage)})` : ''}</div>` : ''}
                        ${req.inclusions ? `<div><span class="font-semibold">Inclusions / Scope:</span> ${escapeHtml(req.inclusions)}</div>` : ''}
                        ${req.status === 'Completed' ? `<div class="pt-1 border-t border-indigo-200 dark:border-indigo-700"><span class="font-semibold">Completed:</span> ${escapeHtml(req.completionDate || '')} by <strong>${escapeHtml(req.technicianName || '')}</strong>${req.invoiceRef ? ` &bull; Inv: ${escapeHtml(req.invoiceRef)}` : ''}<div class="mt-0.5 text-gray-700 dark:text-gray-300">${escapeHtml(req.workPerformed || '')}</div>${req.warrantyNote ? `<div class="text-[11px] text-emerald-700 dark:text-emerald-300 mt-0.5">Warranty: ${escapeHtml(req.warrantyNote)}</div>` : ''}</div>` : ''}
                    </div>
                ` : ''}

                ${isExt && (req.supplier || req.expectedDeliveryDate || vendors.length > 0) ? `
                    <div class="bg-purple-50/70 dark:bg-purple-950/20 p-3 rounded-lg border border-purple-200/60 dark:border-purple-900/40 text-xs space-y-1">
                        <div class="font-bold text-purple-900 dark:text-purple-300">Vendor Purchase Details:</div>
                        <div><span class="font-semibold">${vendors.length > 1 ? `Suppliers (${vendors.length}):` : 'Supplier:'}</span> ${escapeHtml(req.supplier || vendors.map(v => v.name).join(', ') || 'N/A')}${req.supplierTin ? ` &nbsp;|&nbsp; <span class="font-semibold">TIN:</span> ${escapeHtml(req.supplierTin)}` : ''}${req.paymentTerms ? ` &nbsp;|&nbsp; <span class="font-semibold">Terms:</span> ${escapeHtml(normalizePaymentTerm(req.paymentTerms))}` : ''}</div>
                        <div><span class="font-semibold">Order / Quote Ref:</span> ${escapeHtml(req.orderRef || 'N/A')}</div>
                        <div><span class="font-semibold">Expected Delivery:</span> ${escapeHtml(req.expectedDeliveryDate || 'N/A')}${req.deliveryTerms ? ` &nbsp;|&nbsp; <span class="font-semibold">Delivery Terms:</span> ${escapeHtml(req.deliveryTerms)}` : ''}</div>
                        ${req.receivingStore ? `<div><span class="font-semibold">Receiving Store:</span> ${escapeHtml(req.receivingStore)}</div>` : ''}
                        ${req.deliveryNote ? `<div><span class="font-semibold">Last Delivery Note / Inv #:</span> ${escapeHtml(req.deliveryNote)}</div>` : ''}
                        ${req.purchasingNotes ? `<div><span class="font-semibold">Purchasing Notes:</span> ${escapeHtml(req.purchasingNotes)}</div>` : ''}
                    </div>
                ` : ''}

                ${amendmentsList}
                ${apPaymentBox}
                ${rfqBox}
                ${rtvBox}
                ${rsnBox}
                ${attachmentsBox}

                ${req.shortagePending || req.shortageConsentDecision || req.shortageReason ? `
                    <div class="bg-orange-50/90 dark:bg-orange-950/30 p-3.5 rounded-lg border border-orange-300 dark:border-orange-700 text-xs space-y-1">
                        <div class="font-bold text-orange-900 dark:text-orange-200 flex items-center gap-1.5">
                            <i class="fas fa-balance-scale-right text-orange-600 dark:text-orange-400"></i>
                            ${req.shortagePending ? 'Cash / Supply Shortage — Awaiting Department Permission' : `Partial Purchase Notice (${escapeHtml(req.shortageConsentDecision || 'Recorded')})`}
                        </div>
                        ${req.shortageSummary ? `<div><span class="font-semibold">Purchased / Available:</span> ${escapeHtml(req.shortageSummary)}</div>` : ''}
                        ${req.shortageReason ? `<div><span class="font-semibold">Reason:</span> ${escapeHtml(req.shortageReason)}</div>` : ''}
                        ${req.shortageProposedByEmail ? `<div class="text-[11px] text-orange-800/80 dark:text-orange-300/80">Reported by ${escapeHtml(req.shortageProposedByEmail)}${req.shortageDecidedByEmail ? ` &bull; Responded by ${escapeHtml(req.shortageDecidedByEmail)}` : ''}</div>` : ''}
                    </div>
                ` : ''}

                ${req.approvalNotes ? `
                    <div class="bg-blue-50/70 dark:bg-blue-950/20 p-3 rounded-lg border border-blue-200/60 dark:border-blue-900/40 text-xs">
                        <span class="font-bold text-blue-900 dark:text-blue-300">${escapeHtml(req.processedByRole || 'Approver')} Decision Notes:</span>
                        <p class="text-gray-700 dark:text-gray-300 mt-0.5">${escapeHtml(req.approvalNotes)}</p>
                    </div>
                ` : ''}

                <div>
                    <h4 class="text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-2">Approved Items</h4>
                    <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                        <table class="min-w-full text-xs">
                            <thead class="bg-gray-50 dark:bg-gray-750 text-gray-500 dark:text-gray-400 uppercase tracking-wider border-b border-gray-200 dark:border-gray-700">
                                <tr>
                                    <th class="py-2 px-3 text-left">Item</th>
                                    <th class="py-2 px-3 text-center">Qty</th>
                                    <th class="py-2 px-3 text-right">Unit Price</th>
                                    <th class="py-2 px-3 text-right">Total</th>
                                    <th class="py-2 px-3 text-center">Fulfillment</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-gray-150 dark:divide-gray-700/60 bg-white dark:bg-gray-800">
                                ${itemsRows}
                            </tbody>
                        </table>
                    </div>
                </div>
                ${rejectedItemsBox}
                ${hasFinBreakdown ? `
                <div class="bg-gray-50 dark:bg-gray-750 p-3 rounded-lg border border-gray-200 dark:border-gray-700 text-xs space-y-1 w-full sm:max-w-xs sm:ml-auto">
                    ${hasPriceVariance ? `<div class="flex justify-between text-gray-500"><span>Original Estimate:</span><span>${money(origEstimate)}</span></div>` : ''}
                    <div class="flex justify-between"><span class="text-gray-500">Items Subtotal:</span><span class="font-semibold">${money(req.actualSubtotalCost ?? req.subtotalCost ?? 0)}</span></div>
                    ${Number(req.discountAmount || 0) > 0 ? `<div class="flex justify-between text-emerald-700 dark:text-emerald-400"><span>Discount:</span><span>-${money(req.discountAmount)}</span></div>` : ''}
                    ${Number(req.taxRate || 0) > 0 ? `<div class="flex justify-between"><span>${escapeHtml(req.taxLabel || 'VAT')} (${Number(req.taxRate)}%${req.taxIncluded ? ' Incl.' : ''}):</span><span>${req.taxIncluded ? `${money(req.actualTaxAmount ?? req.taxAmount ?? 0)} incl.` : money(req.actualTaxAmount ?? req.taxAmount ?? 0)}</span></div>` : ''}
                    <div class="flex justify-between font-extrabold text-sm pt-1 border-t border-gray-200 dark:border-gray-600"><span>Grand Total:</span><span>${money(effectiveTotal)}</span></div>
                </div>
                ` : ''}
            </div>
            <div class="p-3 sm:p-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-750 flex flex-wrap justify-between items-center gap-2 shrink-0">
                <button type="button" id="footer-close-details-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">Close</button>
                <div class="flex flex-wrap items-center gap-2">
                    ${officialVoucherBtnsHtml}
                    <a href="${escapeHtml(buildMailtoHref({ to: req.createdByEmail || '', subject: `${getHotelSettings().hotelName} — ${getDisplayRequestRef(req)} (${req.status})`, body: `Request ${getDisplayRequestRef(req)}\nDepartment: ${req.department || ''}\nStatus: ${req.status}\nTotal: ${money(effectiveTotal)}\n` }))}" class="px-3 py-2 border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 text-teal-800 dark:text-teal-200 rounded text-sm font-semibold transition-colors flex items-center" title="Send email via default mail app">
                        <i class="fas fa-envelope mr-1.5"></i>Email
                    </a>
                    ${hasPermission(state.userRole, 'archive_requests') && (isRequestArchivable(req) || req.archived === true) ? `
                    <button type="button" class="toggle-archive-request-btn px-3 py-2 border border-slate-300 dark:border-slate-600 bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 text-slate-700 dark:text-slate-200 rounded text-sm font-semibold transition-colors flex items-center" data-id="${escapeHtml(req.id)}" data-archive="${req.archived === true ? 'false' : 'true'}">
                        <i class="fas ${req.archived === true ? 'fa-box-open' : 'fa-archive'} mr-1.5"></i>${req.archived === true ? 'Restore' : 'Archive'}
                    </button>` : ''}
                    ${hasPermission(state.userRole, 'create_request') ? `
                    <button type="button" class="modal-detail-action-duplicate-btn px-3.5 py-2 border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-200 rounded text-sm font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}">
                        <i class="fas fa-copy mr-1.5"></i>${['Rejected', 'Cancelled'].includes(req.status) ? 'Resubmit' : 'Duplicate'}
                    </button>` : ''}
                    ${grnBtnHtml}
                    ${canRecordRtv ? `<button type="button" class="modal-detail-action-rtv-btn px-3.5 py-2 border border-rose-300 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-200 rounded text-sm font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-undo-alt mr-1.5"></i>Return / RTV</button>` : ''}
                    ${canRecordRsn ? `<button type="button" class="open-rsn-modal-btn px-3.5 py-2 border border-teal-300 dark:border-teal-700 bg-teal-50 dark:bg-teal-950/40 hover:bg-teal-100 dark:hover:bg-teal-900/60 text-teal-800 dark:text-teal-200 rounded text-sm font-semibold transition-colors shadow-sm flex items-center" data-id="${escapeHtml(req.id)}"><i class="fas fa-undo mr-1.5"></i>Return to Store</button>` : ''}
                    ${actionBtnHtml}
                </div>
            </div>
        </div>
    `;

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-request-details-modal-btn').addEventListener('click', hideRequestDetailsModal);
    const footerClose = document.getElementById('footer-close-details-btn');
    if (footerClose) footerClose.addEventListener('click', hideRequestDetailsModal);

    // Contextual button listeners inside details modal
    const issueBtn = modal.querySelector('.modal-detail-action-issue-btn');
    if (issueBtn) {
        issueBtn.addEventListener('click', () => {
            hideRequestDetailsModal();
            showIssueRequisitionModal(req);
        });
    }
    const orderBtn = modal.querySelector('.modal-detail-action-order-btn');
    if (orderBtn) {
        orderBtn.addEventListener('click', () => {
            hideRequestDetailsModal();
            showOrderPOModal(req);
        });
    }
    const recvBtn = modal.querySelector('.modal-detail-action-receive-btn');
    if (recvBtn) {
        recvBtn.addEventListener('click', () => {
            hideRequestDetailsModal();
            showReceiveGoodsModal(req);
        });
    }
    const dupBtn = modal.querySelector('.modal-detail-action-duplicate-btn');
    if (dupBtn) {
        dupBtn.addEventListener('click', () => {
            hideRequestDetailsModal();
            duplicateRequestToForm(req);
        });
    }
    const payBtn = modal.querySelector('.modal-detail-action-payment-btn');
    if (payBtn) {
        payBtn.addEventListener('click', () => showRecordPaymentModal(req));
    }
    const rtvBtn = modal.querySelector('.modal-detail-action-rtv-btn');
    if (rtvBtn) {
        rtvBtn.addEventListener('click', () => showReturnVendorModal(req));
    }
    const attachBtn = modal.querySelector('.modal-detail-action-attach-btn');
    if (attachBtn) {
        attachBtn.addEventListener('click', () => showAttachmentsModal(req));
    }
}

export function showRecordPaymentModal(req) {
    const modal = document.getElementById('record-payment-modal');
    if (!modal || !req) return;
    const summary = computePaymentSummary(req);
    const todayIso = getLocalDateIsoString();
    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md mx-4 max-h-[90vh] overflow-y-auto">
            <div class="p-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-teal-50 dark:bg-gray-750">
                <h3 class="text-base font-bold text-gray-800 dark:text-gray-100"><i class="fas fa-money-bill-wave text-teal-600 mr-2"></i>Record Supplier Payment</h3>
                <button type="button" id="close-payment-modal-btn" class="text-gray-400 hover:text-gray-600"><i class="fas fa-times"></i></button>
            </div>
            <form id="record-payment-form" class="p-5 space-y-3 text-xs">
                <input type="hidden" id="pay-req-id" value="${escapeHtml(req.id)}">
                <div class="p-3 rounded-lg bg-gray-50 dark:bg-gray-750 border border-gray-200 dark:border-gray-700 grid grid-cols-3 gap-2 text-center">
                    <div><span class="block text-gray-500">Net Payable</span><strong>${money(summary.netPayable)}</strong></div>
                    <div><span class="block text-gray-500">Paid</span><strong class="text-emerald-600">${money(summary.paidAmount)}</strong></div>
                    <div><span class="block text-gray-500">Balance Due</span><strong class="text-amber-700">${money(summary.balanceDue)}</strong></div>
                </div>
                <div>
                    <label for="pay-amount" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Payment Amount (${escapeHtml(getHotelSettings().currency)}) *</label>
                    <input type="number" id="pay-amount" step="0.01" min="0.01" max="${summary.balanceDue.toFixed(2)}" value="${summary.balanceDue.toFixed(2)}" required class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="pay-date" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Payment Date *</label>
                        <input type="date" id="pay-date" value="${todayIso}" required class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                    </div>
                    <div>
                        <label for="pay-due-date" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Invoice Due Date</label>
                        <input type="date" id="pay-due-date" value="${escapeHtml(summary.dueDate || todayIso)}" class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                    </div>
                </div>
                <div>
                    <label for="pay-method" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Payment Method</label>
                    <select id="pay-method" class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                        <option>Bank Transfer</option>
                        <option>Cash</option>
                        <option>Cheque</option>
                        <option>Petty Cash</option>
                        <option>Mobile Money</option>
                    </select>
                </div>
                <div>
                    <label for="pay-reference" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Receipt / Bank Ref # *</label>
                    <input type="text" id="pay-reference" placeholder="e.g. CBE-FT261209..." required class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                </div>
                <div class="flex justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-payment-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded font-semibold">Save Payment</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-payment-modal-btn')?.addEventListener('click', hideRecordPaymentModal);
    document.getElementById('cancel-payment-modal-btn')?.addEventListener('click', hideRecordPaymentModal);
}

export function hideRecordPaymentModal() {
    const modal = document.getElementById('record-payment-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 200);
}

export function showReturnVendorModal(req) {
    const modal = document.getElementById('rtv-modal');
    if (!modal || !req) return;
    const rowsHtml = (req.items || []).map((it, idx) => {
        const rec = Number(it.receivedQuantity || 0);
        const alreadyRet = Number(it.returnedQuantity || 0);
        const returnable = Math.max(0, roundQty(rec - alreadyRet));
        const unitPrice = Number((it.actualPrice > 0 ? it.actualPrice : it.price) || 0);
        if (returnable <= 0) return '';
        return `
            <tr>
                <td class="py-2 px-2 font-medium">${escapeHtml(it.name)}<div class="text-[10px] text-gray-400">Unit: ${escapeHtml(it.unit || '')} @ ${money(unitPrice)}</div></td>
                <td class="py-2 px-2 text-center">${returnable}</td>
                <td class="py-2 px-2 text-center">
                    <input type="number" step="any" min="0" max="${returnable}" value="0" data-index="${idx}" data-price="${unitPrice}" class="rtv-qty-input w-20 p-1 text-center border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                </td>
            </tr>`;
    }).filter(Boolean).join('');

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-lg mx-4 max-h-[90vh] overflow-y-auto">
            <div class="p-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-rose-50 dark:bg-gray-750">
                <h3 class="text-base font-bold text-gray-800 dark:text-gray-100"><i class="fas fa-undo-alt text-rose-600 mr-2"></i>Return to Vendor / Credit Note (RTV)</h3>
                <button type="button" id="close-rtv-modal-btn" class="text-gray-400 hover:text-gray-600"><i class="fas fa-times"></i></button>
            </div>
            <form id="rtv-form" class="p-5 space-y-3 text-xs">
                <input type="hidden" id="rtv-req-id" value="${escapeHtml(req.id)}">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="rtv-credit-note" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Credit Note / RTV # *</label>
                        <input type="text" id="rtv-credit-note" placeholder="e.g. CN-${escapeHtml(req.id.substring(0, 6).toUpperCase())}" required class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                    </div>
                    <div>
                        <label for="rtv-reason" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Reason *</label>
                        <input type="text" id="rtv-reason" placeholder="Damaged, expired, wrong spec..." required class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                    </div>
                </div>
                <div class="overflow-x-auto border border-gray-200 dark:border-gray-700 rounded">
                    <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                        <thead class="bg-gray-50 dark:bg-gray-750"><tr>
                            <th class="py-2 px-2 text-left">Item</th>
                            <th class="py-2 px-2 text-center">Returnable</th>
                            <th class="py-2 px-2 text-center">Return Qty</th>
                        </tr></thead>
                        <tbody class="divide-y divide-gray-150 dark:divide-gray-700">${rowsHtml || '<tr><td colspan="3" class="p-3 text-center text-gray-500">No returnable received quantities.</td></tr>'}</tbody>
                    </table>
                </div>
                <p class="text-[11px] text-amber-700 dark:text-amber-300"><i class="fas fa-info-circle mr-1"></i>Returning goods atomically reduces Store stock, logs an OUT audit movement, and deducts the credit value from Net Payable.</p>
                <div class="flex justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-rtv-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded font-semibold">Record Return</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-rtv-modal-btn')?.addEventListener('click', hideReturnVendorModal);
    document.getElementById('cancel-rtv-modal-btn')?.addEventListener('click', hideReturnVendorModal);
}

export function hideReturnVendorModal() {
    const modal = document.getElementById('rtv-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 200);
}

export function showAttachmentsModal(req) {
    const modal = document.getElementById('attachments-modal');
    if (!modal || !req) return;
    const cloudReady = Boolean(state.attachmentsConfig?.cloudName && state.attachmentsConfig?.uploadPreset);
    const defaultMode = cloudReady ? 'upload' : 'link';
    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md mx-4 max-h-[90vh] overflow-y-auto">
            <div class="p-4 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-indigo-50 dark:bg-gray-750">
                <h3 class="text-base font-bold text-gray-800 dark:text-gray-100"><i class="fas fa-paperclip text-indigo-600 mr-2"></i>Attach Invoice / Quote / Receipt</h3>
                <button type="button" id="close-attachments-modal-btn" class="text-gray-400 hover:text-gray-600" aria-label="Close modal"><i class="fas fa-times"></i></button>
            </div>
            <form id="attachment-form" class="p-5 space-y-3 text-xs">
                <input type="hidden" id="attach-req-id" value="${escapeHtml(req.id)}">
                <input type="hidden" id="attach-mode" value="${defaultMode}">
                <div class="grid grid-cols-2 gap-1.5 p-1 bg-gray-100 dark:bg-gray-700 rounded-lg">
                    <button type="button" data-attach-tab="upload" class="attach-tab-btn py-1.5 px-2 rounded font-semibold transition-colors ${defaultMode === 'upload' ? 'bg-white dark:bg-gray-800 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-gray-600 dark:text-gray-300'}"><i class="fas fa-cloud-upload-alt mr-1"></i>Upload File</button>
                    <button type="button" data-attach-tab="link" class="attach-tab-btn py-1.5 px-2 rounded font-semibold transition-colors ${defaultMode === 'link' ? 'bg-white dark:bg-gray-800 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-gray-600 dark:text-gray-300'}"><i class="fas fa-link mr-1"></i>Paste HTTPS Link</button>
                </div>
                <div>
                    <label for="attach-label" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Label / Document Name *</label>
                    <input type="text" id="attach-label" placeholder="e.g. Supplier Invoice #1042" required class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                </div>
                <div>
                    <label for="attach-type" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Document Type</label>
                    <select id="attach-type" class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                        <option>Supplier Invoice</option>
                        <option>Delivery Note</option>
                        <option>Vendor Quote</option>
                        <option>Payment Receipt</option>
                        <option>RTV / Credit Note</option>
                    </select>
                </div>
                <div id="attach-upload-panel" class="${defaultMode === 'upload' ? '' : 'hidden'} space-y-2">
                    ${cloudReady
                        ? `<label for="attach-file-input" class="block font-semibold text-gray-700 dark:text-gray-200">Select PDF or Image (max 10 MB) *</label>
                           <input type="file" id="attach-file-input" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" class="w-full text-xs text-gray-700 dark:text-gray-200 file:mr-2 file:py-1.5 file:px-3 file:rounded file:border-0 file:text-xs file:font-semibold file:bg-indigo-100 file:text-indigo-700 hover:file:bg-indigo-200">
                           <p class="text-[11px] text-gray-500">Uploads securely to Cloudinary folder <code>${escapeHtml(state.attachmentsConfig.folder || 'hotel-po-attachments')}</code> (PDF, JPG, PNG, WebP).</p>`
                        : `<div class="p-3 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-[11px]">
                               <i class="fas fa-info-circle mr-1"></i>Cloudinary direct uploads aren't configured yet. Ask your System Admin to enter the <strong>Cloud Name</strong> and <strong>Unsigned Upload Preset</strong> under <strong>Settings &rarr; Cloudinary PO Attachments</strong>, or use the <strong>Paste HTTPS Link</strong> tab.
                           </div>`
                    }
                </div>
                <div id="attach-link-panel" class="${defaultMode === 'link' ? '' : 'hidden'}">
                    <label for="attach-url" class="block font-semibold text-gray-700 dark:text-gray-200 mb-1">Secure Link (https://) *</label>
                    <input type="url" id="attach-url" placeholder="https://drive.google.com/..." class="w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 rounded">
                    <p class="text-[11px] text-gray-500 mt-1">Only secure <code>https://</code> links (Google Drive, Dropbox, Cloudinary, etc.) are accepted.</p>
                </div>
                <div class="flex justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-attachments-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-semibold">Attach Document</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-attachments-modal-btn')?.addEventListener('click', hideAttachmentsModal);
    document.getElementById('cancel-attachments-modal-btn')?.addEventListener('click', hideAttachmentsModal);
    const modeInput = modal.querySelector('#attach-mode');
    const uploadPanel = modal.querySelector('#attach-upload-panel');
    const linkPanel = modal.querySelector('#attach-link-panel');
    modal.querySelectorAll('.attach-tab-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const tab = btn.dataset.attachTab;
            if (modeInput) modeInput.value = tab;
            uploadPanel?.classList.toggle('hidden', tab !== 'upload');
            linkPanel?.classList.toggle('hidden', tab !== 'link');
            modal.querySelectorAll('.attach-tab-btn').forEach(b => {
                const active = b.dataset.attachTab === tab;
                b.className = `attach-tab-btn py-1.5 px-2 rounded font-semibold transition-colors ${active ? 'bg-white dark:bg-gray-800 text-indigo-700 dark:text-indigo-300 shadow-sm' : 'text-gray-600 dark:text-gray-300'}`;
            });
        });
    });
}

export function hideAttachmentsModal() {
    const modal = document.getElementById('attachments-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 200);
}

/**
 * Clones an existing request into the New Request form while enforcing fresh live Store locks
 * (unit & catalog price) and clearing Required By Date so the user picks today or a future date.
 */
export function duplicateRequestToForm(req) {
    if (!req || !hasPermission(state.userRole, 'create_request')) {
        showNotification("You don't have permission to create requests.", true);
        return;
    }
    const canOverrideDept = hasAnyApprovalPermission(state.userRole) || normalizeRole(state.userRole) === 'System Administrator';
    const draft = buildDuplicateRequestDraft(req, {
        currentUserDepartment: state.userDepartment || 'Other',
        canOverrideDept
    });

    showSection('new-request');

    const overrideCheck = document.getElementById('req-dept-override-check');
    const overrideSelect = document.getElementById('req-department-override');
    const selectWrapper = document.getElementById('req-dept-select-wrapper');
    const reqDeptHidden = document.getElementById('req-department');
    const reqDeptDisplay = document.getElementById('req-dept-display');
    if (draft.shouldOverrideDept && overrideCheck && overrideSelect) {
        overrideCheck.checked = true;
        if (selectWrapper) selectWrapper.classList.remove('hidden');
        overrideSelect.value = draft.department;
        if (reqDeptHidden) reqDeptHidden.value = draft.department;
        if (reqDeptDisplay) reqDeptDisplay.textContent = `${draft.department} (Overridden)`;
    } else {
        if (reqDeptHidden) reqDeptHidden.value = draft.department;
        if (reqDeptDisplay) reqDeptDisplay.textContent = draft.department;
    }

    const reqTypePo = document.getElementById('req-type-po');
    const reqTypeReq = document.getElementById('req-type-requisition');
    const reqTypeSvc = document.getElementById('req-type-service');
    const isSvc = draft.requestType === 'Service Order';
    const isPo = draft.requestType === 'Purchase Order';
    const isExt = isPo || isSvc;
    if (reqTypePo && reqTypeReq) {
        reqTypePo.checked = isPo;
        reqTypeReq.checked = !isPo && !isSvc;
        if (reqTypeSvc) reqTypeSvc.checked = isSvc;
    }
    syncReqTypeUI(draft.requestType);

    if (isSvc) {
        const catEl = document.getElementById('req-service-category');
        const typEl = document.getElementById('req-service-type');
        const assetEl = document.getElementById('req-asset-ref');
        const mileEl = document.getElementById('req-asset-mileage');
        const dueEl = document.getElementById('req-next-service-due');
        if (catEl && draft.serviceCategory) catEl.value = draft.serviceCategory;
        if (typEl && draft.serviceType) typEl.value = draft.serviceType;
        if (assetEl) assetEl.value = draft.assetReference || '';
        if (mileEl) mileEl.value = draft.currentMileage || '';
        if (dueEl) dueEl.value = '';
    }

    const directCb = document.getElementById('req-for-dept-use');
    if (directCb && isPo) directCb.checked = draft.forDepartmentUse;

    const prioEl = document.getElementById('req-priority');
    if (prioEl) prioEl.value = draft.priority;
    const purposeEl = document.getElementById('req-purpose');
    if (purposeEl) purposeEl.value = draft.purpose || '';
    const notesEl = document.getElementById('req-notes');
    if (notesEl) notesEl.value = draft.notes;
    const dateEl = document.getElementById('req-date');
    if (dateEl) dateEl.value = '';
    syncReqDateMin();

    const addVatCb = document.getElementById('req-add-vat-checkbox');
    const taxInp = document.getElementById('req-tax-rate');
    const discInp = document.getElementById('req-discount');
    if (isExt) {
        if (addVatCb) addVatCb.checked = !draft.taxIncluded;
        if (taxInp) taxInp.value = draft.taxRate || 15;
        if (discInp) discInp.value = draft.discountAmount || 0;
    }

    const container = document.getElementById('items-container');
    if (container) {
        container.innerHTML = '';
        const list = draft.items.length > 0 ? draft.items : [{ name: '', quantity: 1, unit: isSvc ? 'Service' : 'Pcs', price: 0, priceUnknown: false }];
        list.forEach(it => {
            addRequestItemRow();
            const rows = container.querySelectorAll('.item-row');
            const row = rows[rows.length - 1];
            const nameInput = row.querySelector('.item-name');
            const specInput = row.querySelector('.item-spec');
            const qtyInput = row.querySelector('.item-quantity');
            const unitSelect = row.querySelector('.item-unit');
            const customUnitInp = row.querySelector('.item-unit-custom');
            const priceInput = row.querySelector('.item-price');
            if (nameInput) nameInput.value = it.name;
            if (specInput) specInput.value = it.specification || '';
            if (qtyInput) qtyInput.value = it.quantity;
            if (unitSelect && it.unit) {
                if (Array.from(unitSelect.options).some(o => o.value === it.unit)) {
                    unitSelect.value = it.unit;
                } else {
                    unitSelect.value = '__other__';
                    if (customUnitInp) {
                        customUnitInp.classList.remove('hidden');
                        customUnitInp.value = it.unit;
                    }
                }
            }
            handleItemRowNameChange(row);
            if (isExt) {
                if (it.priceUnknown) {
                    handleItemPriceUnknownToggle(row, true);
                } else if (priceInput && it.price >= 0) {
                    priceInput.value = Number(it.price).toFixed(2);
                    row.dataset.basePrice = Number(it.price);
                }
            }
            updateItemSubtotal(row);
        });
    }
    updateTotalCost();
    showNotification(`Cloned ${draft.items.length || 0} item(s) into form — select Required By Date and submit.`);
}

export function hideRequestDetailsModal() {
    const modal = document.getElementById('request-details-modal');
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Request Form Helpers
// ============================================================================

export function addRequestItemRow() {
    const container = document.getElementById('items-container');
    if (!container) return;
    const reqRadio = document.getElementById('req-type-requisition');
    const isPoActive = !(reqRadio && reqRadio.checked);
    const itemRow = document.createElement('div');
    itemRow.className = 'item-row grid grid-cols-12 gap-2 md:gap-3 items-start bg-gray-50/50 dark:bg-gray-800/40 p-2.5 rounded-lg border border-gray-100 dark:border-gray-700/50';
    itemRow.dataset.basePrice = "0";
    itemRow.dataset.baseUnit = "Pcs";
    itemRow.dataset.packageSize = "1";
    itemRow.dataset.conversionFactor = "1";
    itemRow.dataset.inStore = "false";
    itemRow.dataset.storeStock = "0";
    itemRow.dataset.storeUnit = "";
    itemRow.dataset.matchedItemId = "";
    itemRow.dataset.priceUnknown = "false";
    const curr = escapeHtml(getHotelSettings().currency);
    itemRow.innerHTML = `
        <div class="col-span-12 md:col-span-4">
            <label class="block md:hidden text-xs font-semibold text-gray-500 mb-1">Item Name</label>
            <input type="text" class="item-name w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-md transition-colors duration-300 text-sm" list="inventory-items-list" placeholder="Search item..." required autocomplete="off">
            <input type="text" maxlength="120" class="item-spec w-full mt-1 p-1.5 border border-gray-200 dark:border-gray-700 dark:bg-gray-700/70 dark:text-gray-200 rounded text-xs" placeholder="Specification / brand / grade (optional)">
            <div class="item-stock-hint text-[11px] mt-1 font-medium hidden"></div>
        </div>
        <div class="col-span-6 md:col-span-2">
            <label class="block md:hidden text-xs font-semibold text-gray-500 mb-1">Quantity</label>
            <input type="number" step="any" min="0.01" value="1" class="item-quantity w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-md transition-colors duration-300 text-sm text-center" required>
        </div>
        <div class="col-span-6 md:col-span-2">
            <label class="block md:hidden text-xs font-semibold text-gray-500 mb-1">Unit</label>
            <select class="item-unit w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-md transition-colors duration-300 text-sm">
                ${buildUnitOptionsHtml('Pcs')}
            </select>
            <input type="text" class="item-unit-custom hidden w-full mt-1 p-1.5 border border-blue-300 dark:border-blue-700 dark:bg-gray-700 dark:text-gray-100 rounded text-xs" placeholder="Custom unit...">
            <div class="item-unit-note text-[10px] text-blue-600 dark:text-blue-400 mt-0.5 hidden truncate font-medium"></div>
        </div>
        <div class="col-span-6 md:col-span-2">
            <label class="block md:hidden text-xs font-semibold text-gray-500 mb-1">Unit Price (${curr})</label>
            <input type="number" step="0.01" min="0" value="0.00" class="item-price w-full p-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-md transition-colors duration-300 text-sm text-right" required>
            <div class="item-price-lock-note ${isPoActive ? 'hidden' : ''} text-[10px] text-gray-500 dark:text-gray-400 mt-0.5 font-medium"><i class="fas fa-lock mr-1"></i>Set by Store item</div>
            <label class="item-price-unknown-wrap ${isPoActive ? 'flex' : 'hidden'} items-center gap-1 mt-1 text-[11px] text-amber-700 dark:text-amber-300 font-medium cursor-pointer select-none" title="Select if you do not know the vendor price yet — Purchasing will get a quote">
                <input type="checkbox" class="item-price-unknown rounded text-amber-600 focus:ring-amber-500">
                <span>I don't know price</span>
            </label>
        </div>
        <div class="col-span-4 md:col-span-1 text-right pt-2">
            <label class="block md:hidden text-xs font-semibold text-gray-500 mb-1">Subtotal</label>
            <span class="item-subtotal block p-1 text-gray-900 dark:text-gray-100 font-semibold text-sm">${money(0)}</span>
        </div>
        <div class="col-span-2 md:col-span-1 flex justify-center items-center pt-2">
            <button type="button" class="remove-item-btn p-2 text-red-500 hover:text-red-700 transition-colors" title="Remove row" aria-label="Remove item"><i class="fas fa-trash"></i></button>
        </div>
    `;
    container.appendChild(itemRow);
    syncRowPriceLock(itemRow);
    populateItemNameDatalist();
}

function isRequisitionTypeSelected() {
    const reqRadio = document.getElementById('req-type-requisition');
    if (reqRadio) return Boolean(reqRadio.checked);
    const poRadio = document.getElementById('req-type-po');
    if (poRadio) return !poRadio.checked;
    return false;
}

export function syncRowPriceLock(row, matchedInvItem = null) {
    if (!row) return;
    const priceInput = row.querySelector('.item-price');
    if (!priceInput) return;
    const lockNote = row.querySelector('.item-price-lock-note');
    const isReq = isRequisitionTypeSelected();
    const invItem = matchedInvItem || (row.dataset.matchedItemId
        ? (state.inventoryItemsCache || []).find(i => i.id === row.dataset.matchedItemId)
        : null);

    if (isReq) {
        if (row.dataset.priceUnknown === 'true') {
            row.dataset.priceUnknown = 'false';
            const cb = row.querySelector('.item-price-unknown');
            if (cb) cb.checked = false;
        }
        const storePrice = resolveRequestItemUnitPrice({
            submittedPrice: 0,
            invItem,
            isRequisition: true
        });
        row.dataset.basePrice = storePrice;
        priceInput.disabled = false;
        priceInput.readOnly = true;
        priceInput.required = true;
        priceInput.tabIndex = -1;
        priceInput.placeholder = '0.00';
        priceInput.title = 'Store item price is set by Store catalog and cannot be edited on Department Requisitions.';
        priceInput.value = Number(storePrice).toFixed(2);
        priceInput.classList.remove('opacity-50');
        priceInput.classList.add('bg-gray-100', 'dark:bg-gray-800', 'cursor-not-allowed', 'text-gray-600', 'dark:text-gray-300', 'font-semibold');
        if (lockNote) {
            lockNote.innerHTML = invItem
                ? '<i class="fas fa-lock mr-1"></i>Store price locked'
                : '<i class="fas fa-lock mr-1"></i>Set by Store item';
            lockNote.classList.remove('hidden');
        }
        return;
    }

    const isUnknown = row.dataset.priceUnknown === 'true';
    priceInput.readOnly = false;
    priceInput.disabled = isUnknown;
    priceInput.required = !isUnknown;
    priceInput.tabIndex = isUnknown ? -1 : 0;
    priceInput.title = isUnknown ? 'Quote TBD' : 'Enter estimated vendor unit price';
    priceInput.classList.remove('cursor-not-allowed', 'text-gray-600', 'dark:text-gray-300', 'font-semibold');
    priceInput.classList.toggle('opacity-50', isUnknown);
    priceInput.classList.toggle('bg-gray-100', isUnknown);
    priceInput.classList.toggle('dark:bg-gray-800', isUnknown);
    if (lockNote) lockNote.classList.add('hidden');
}

export function handleItemPriceUnknownToggle(row, isUnknown) {
    if (!row) return;
    const effectiveUnknown = !isRequisitionTypeSelected() && Boolean(isUnknown);
    const priceInput = row.querySelector('.item-price');
    const cb = row.querySelector('.item-price-unknown');
    if (cb) cb.checked = effectiveUnknown;
    row.dataset.priceUnknown = effectiveUnknown ? 'true' : 'false';
    if (priceInput) {
        if (effectiveUnknown) {
            priceInput.value = '';
            priceInput.placeholder = 'Quote TBD';
        } else {
            priceInput.placeholder = '0.00';
            const basePrice = parseFloat(row.dataset.basePrice) || 0;
            const factor = parseFloat(row.dataset.conversionFactor) || 1;
            priceInput.value = basePrice > 0 ? (basePrice * factor).toFixed(2) : '0.00';
        }
    }
    syncRowPriceLock(row);
    updateItemSubtotal(row);
}

/**
 * Computes total requested quantity across all OTHER rows in the request form targeting the same inventory item.
 */
function getOtherRowsRequestedQty(targetRow, invItem) {
    if (!targetRow || !invItem) return 0;
    const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const targetName = norm(invItem.name);
    let sum = 0;
    document.querySelectorAll('#items-container .item-row').forEach(r => {
        if (r === targetRow) return;
        const rName = norm(r.querySelector('.item-name')?.value);
        const sameId = r.dataset.matchedItemId && invItem.id && r.dataset.matchedItemId === invItem.id;
        const sameName = targetName && rName === targetName;
        if (sameId || sameName) {
            const q = Math.max(0, parseFloat(r.querySelector('.item-quantity')?.value) || 0);
            const f = parseFloat(r.dataset.conversionFactor) || 1;
            sum = roundQty(sum + (q * f));
        }
    });
    return sum;
}

/**
 * Validates and renders real-time Store stock hints and quantity limits on a New Request row.
 */
export function validateRequestRowStock(row) {
    if (!row) return;
    const itemNameInput = row.querySelector('.item-name');
    const qtyInput = row.querySelector('.item-quantity');
    const stockHint = row.querySelector('.item-stock-hint');
    const val = (itemNameInput?.value || '').trim();

    const reqTypeInput = document.querySelector('input[name="req-type"]:checked');
    const isRequisition = !reqTypeInput || reqTypeInput.value === 'Requisition';

    const invItem = val ? findInventoryItem({ name: val }, { exactOnly: true }) : null;
    if (!invItem) {
        if (qtyInput) {
            qtyInput.removeAttribute('max');
            qtyInput.classList.remove('border-red-500', 'ring-1', 'ring-red-500');
        }
        if (stockHint) {
            if (!val) {
                stockHint.classList.add('hidden');
                stockHint.innerHTML = '';
            } else if (isRequisition) {
                stockHint.classList.remove('hidden');
                stockHint.className = 'item-stock-hint text-[11px] mt-1 font-medium text-red-600 dark:text-red-400';
                stockHint.innerHTML = `<i class="fas fa-exclamation-triangle mr-1"></i> <span class="font-bold">Not in store inventory.</span> Requisitions require an exact item from Store. (Switch to Purchase Order if ordering new items)`;
            } else {
                stockHint.classList.remove('hidden');
                stockHint.className = 'item-stock-hint text-[11px] mt-1 font-medium text-blue-600 dark:text-blue-400';
                stockHint.innerHTML = `<i class="fas fa-info-circle mr-1"></i> New Item (will be cataloged into store upon delivery receipt)`;
            }
        }
        return;
    }

    const stock = Number(invItem.stock || 0);
    const unitLabel = escapeHtml(invItem.unit || 'units');
    const reservedOpen = getOpenReservedRequisitionQty(invItem);
    const otherRowsQty = getOtherRowsRequestedQty(row, invItem);
    const factor = parseFloat(row.dataset.conversionFactor) || 1;
    const enteredQty = Math.max(0, parseFloat(qtyInput?.value) || 0);
    const enteredBase = roundQty(enteredQty * factor);
    const remainingBase = Math.max(0, roundQty(stock - reservedOpen - otherRowsQty));
    const maxInRowUnit = factor > 0 ? roundQty(remainingBase / factor) : remainingBase;

    if (qtyInput) {
        if (isRequisition && remainingBase > 0) {
            qtyInput.setAttribute('max', String(maxInRowUnit));
        } else if (isRequisition) {
            qtyInput.setAttribute('max', '0');
        } else {
            qtyInput.removeAttribute('max');
        }
    }

    if (!stockHint) return;
    stockHint.classList.remove('hidden');

    if (!isRequisition) {
        if (qtyInput) qtyInput.classList.remove('border-red-500', 'ring-1', 'ring-red-500');
        stockHint.className = 'item-stock-hint text-[11px] mt-1 font-medium text-blue-600 dark:text-blue-400';
        stockHint.innerHTML = `<i class="fas fa-truck-loading mr-1"></i> In Store: <strong>${stock} ${unitLabel}</strong> (External Purchase Order)`;
        return;
    }

    if (stock <= 0) {
        if (qtyInput) qtyInput.classList.add('border-red-500', 'ring-1', 'ring-red-500');
        stockHint.className = 'item-stock-hint text-[11px] mt-1 font-medium text-red-600 dark:text-red-400';
        stockHint.innerHTML = `<i class="fas fa-times-circle mr-1"></i> <span class="font-bold">Out of Stock (0 ${unitLabel})</span> — Submit Purchase Order instead`;
    } else if (enteredBase > roundQty(stock - otherRowsQty) + 0.0001) {
        if (qtyInput) qtyInput.classList.add('border-red-500', 'ring-1', 'ring-red-500');
        stockHint.className = 'item-stock-hint text-[11px] mt-1 font-bold text-red-600 dark:text-red-400';
        stockHint.innerHTML = `<i class="fas fa-ban mr-1"></i> Cannot request ${enteredBase} ${unitLabel}: only ${stock} ${unitLabel} in store${otherRowsQty > 0 ? ` (${otherRowsQty} already in another row)` : ''}! Reduce qty or use Purchase Order.`;
    } else if (enteredBase > remainingBase + 0.0001) {
        if (qtyInput) qtyInput.classList.add('border-red-500', 'ring-1', 'ring-red-500');
        stockHint.className = 'item-stock-hint text-[11px] mt-1 font-bold text-red-600 dark:text-red-400';
        stockHint.innerHTML = `<i class="fas fa-ban mr-1"></i> Only ${remainingBase} ${unitLabel} unreserved (${stock} in store, ${reservedOpen} pending/approved issue).`;
    } else {
        if (qtyInput) qtyInput.classList.remove('border-red-500', 'ring-1', 'ring-red-500');
        stockHint.className = 'item-stock-hint text-[11px] mt-1 font-medium text-emerald-600 dark:text-emerald-400';
        stockHint.innerHTML = `<i class="fas fa-check-circle mr-1"></i> In Store: <strong>${stock} ${unitLabel}</strong>${reservedOpen > 0 ? ` (${remainingBase} ${unitLabel} unreserved)` : ' available'}`;
    }
}

/**
 * Handles typing or selecting an item name from datalist.
 * Synchronizes store inventory data, locks unit of measure to Store unit, and checks available stock.
 */
export function handleItemRowNameChange(row) {
    if (!row) return;
    const itemNameInput = row.querySelector('.item-name');
    if (!itemNameInput) return;

    const val = itemNameInput.value.trim();
    const unitSelect = row.querySelector('.item-unit');
    const customUnitInput = row.querySelector('.item-unit-custom');
    const priceInput = row.querySelector('.item-price');
    const unitNote = row.querySelector('.item-unit-note');
    const isPriceUnknown = row.dataset.priceUnknown === 'true';

    const invItem = val ? findInventoryItem({ name: val }, { exactOnly: true }) : null;

    if (invItem) {
        const storeUnit = getLockedStoreUnit(invItem);
        row.dataset.inStore = "true";
        row.dataset.matchedItemId = invItem.id || "";
        row.dataset.storeStock = invItem.stock || 0;
        row.dataset.storeUnit = storeUnit;
        row.dataset.basePrice = invItem.price || 0;
        row.dataset.baseUnit = storeUnit || 'Pcs';
        row.dataset.packageSize = invItem.packageSize || 1;
        row.dataset.conversionFactor = "1";

        if (unitSelect) {
            if (storeUnit) {
                unitSelect.innerHTML = `<option value="${escapeHtml(storeUnit)}" selected>${escapeHtml(formatUnitLabel(storeUnit))}</option>`;
                unitSelect.value = storeUnit;
                unitSelect.disabled = true;
                unitSelect.classList.add('bg-gray-100', 'dark:bg-gray-800', 'cursor-not-allowed', 'font-semibold');
                if (customUnitInput) {
                    customUnitInput.value = '';
                    customUnitInput.classList.add('hidden');
                    customUnitInput.required = false;
                }
                if (unitNote) {
                    unitNote.innerHTML = `<i class="fas fa-lock mr-1"></i>Store unit: ${escapeHtml(storeUnit)} (locked)`;
                    unitNote.classList.remove('hidden');
                }
            } else {
                const prevSel = unitSelect.value && unitSelect.value !== '__other__' ? unitSelect.value : 'Pcs';
                unitSelect.innerHTML = buildUnitOptionsHtml(prevSel);
                unitSelect.disabled = false;
                unitSelect.classList.remove('bg-gray-100', 'dark:bg-gray-800', 'cursor-not-allowed', 'font-semibold');
                if (unitNote) unitNote.classList.add('hidden');
            }
        }

        if (priceInput && !isPriceUnknown) {
            priceInput.value = Number(invItem.price || 0).toFixed(2);
        }
    } else {
        row.dataset.inStore = "false";
        row.dataset.matchedItemId = "";
        row.dataset.storeStock = "0";
        row.dataset.storeUnit = "";
        if (unitSelect && unitSelect.disabled) {
            unitSelect.innerHTML = buildUnitOptionsHtml('Pcs');
            unitSelect.disabled = false;
            unitSelect.classList.remove('bg-gray-100', 'dark:bg-gray-800', 'cursor-not-allowed', 'font-semibold');
        }
        const currentPrice = isPriceUnknown ? 0 : (parseFloat(priceInput ? priceInput.value : 0) || 0);
        const currentUnit = (unitSelect?.value === '__other__' ? customUnitInput?.value.trim() : unitSelect?.value) || 'Pcs';
        row.dataset.basePrice = currentPrice;
        row.dataset.baseUnit = currentUnit;
        row.dataset.packageSize = 1;
        row.dataset.conversionFactor = 1;

        if (unitNote) unitNote.classList.add('hidden');
    }

    syncRowPriceLock(row, invItem);
    document.querySelectorAll('#items-container .item-row').forEach(r => validateRequestRowStock(r));
    updateItemSubtotal(row);
}

/**
 * Handles unit of measure changes on new/unlisted items; enforces locked Store unit when item is already in Store.
 */
export function handleItemRowUnitChange(row) {
    if (!row) return;
    const unitSelect = row.querySelector('.item-unit');
    const customUnitInput = row.querySelector('.item-unit-custom');
    const priceInput = row.querySelector('.item-price');
    const unitNote = row.querySelector('.item-unit-note');
    if (!unitSelect || !priceInput) return;

    const lockedUnit = row.dataset.storeUnit || '';
    if (lockedUnit) {
        unitSelect.innerHTML = `<option value="${escapeHtml(lockedUnit)}" selected>${escapeHtml(formatUnitLabel(lockedUnit))}</option>`;
        unitSelect.value = lockedUnit;
        unitSelect.disabled = true;
        if (customUnitInput) {
            customUnitInput.value = '';
            customUnitInput.classList.add('hidden');
            customUnitInput.required = false;
        }
        row.dataset.conversionFactor = "1";
        syncRowPriceLock(row);
        validateRequestRowStock(row);
        updateItemSubtotal(row);
        return;
    }

    const isCustom = unitSelect.value === '__other__';
    if (customUnitInput) {
        customUnitInput.classList.toggle('hidden', !isCustom);
        customUnitInput.required = isCustom;
    }

    const selectedUnit = isCustom ? (customUnitInput?.value.trim() || 'Unit') : unitSelect.value;
    row.dataset.baseUnit = selectedUnit;
    row.dataset.conversionFactor = "1";
    if (unitNote) unitNote.classList.add('hidden');

    syncRowPriceLock(row);
    validateRequestRowStock(row);
    updateItemSubtotal(row);
}

export function populateItemNameDatalist() {
    const datalist = document.getElementById('inventory-items-list');
    if (datalist) {
        datalist.innerHTML = (state.inventoryItemsCache || []).map(item => {
            const stockInfo = `${Number(item.stock || 0)} ${escapeHtml(item.unit || '')} in store`;
            const priceInfo = item.price ? ` — ${money(item.price)}` : '';
            return `<option value="${escapeHtml(item.name)}">${stockInfo}${escapeHtml(priceInfo)}</option>`;
        }).join('');
    }
}

export function updateItemSubtotal(row) {
    const subEl = row.querySelector('.item-subtotal');
    if (row.dataset.priceUnknown === 'true') {
        if (subEl) subEl.innerHTML = '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 text-[11px] font-bold">Quote TBD</span>';
        updateTotalCost();
        return;
    }
    const price = parseFloat(row.querySelector('.item-price').value) || 0;
    const quantity = parseFloat(row.querySelector('.item-quantity').value) || 0;
    const subtotal = price * quantity;
    if (subEl) subEl.textContent = money(subtotal);
    updateTotalCost();
}

export function syncReqDateMin() {
    const reqDateInput = document.getElementById('req-date');
    const todayIso = getLocalDateIsoString();
    if (!reqDateInput || !todayIso) return todayIso;
    reqDateInput.min = todayIso;
    if (reqDateInput.value && !isRequiredByDateValid(reqDateInput.value)) {
        reqDateInput.value = '';
    }
    return todayIso;
}

function getSelectedRequestType() {
    const svcRadio = document.getElementById('req-type-service');
    if (svcRadio && svcRadio.checked) return 'Service Order';
    const reqRadio = document.getElementById('req-type-requisition');
    if (reqRadio && reqRadio.checked) return 'Requisition';
    return 'Purchase Order';
}

export function syncReqTypeUI(selectedValue = null) {
    const activeType = selectedValue || getSelectedRequestType();
    const isSvc = activeType === 'Service Order' || activeType === 'service';
    const isPo = activeType === 'Purchase Order' || activeType === 'purchase';
    const isExt = isPo || isSvc;
    const reqLabel = document.getElementById('req-type-requisition-label');
    const poLabel = document.getElementById('req-type-po-label');
    const svcLabel = document.getElementById('req-type-service-label');
    const svcWrap = document.getElementById('req-service-fields-wrap');
    const financialsBox = document.getElementById('req-po-financials');
    const directWrap = document.getElementById('req-po-direct-issue-wrap');
    const directCb = document.getElementById('req-for-dept-use');
    const addVatCb = document.getElementById('req-add-vat-checkbox');
    const taxInp = document.getElementById('req-tax-rate');
    const taxWrap = document.getElementById('req-tax-rate-input-wrap');
    const discInp = document.getElementById('req-discount');
    const dept = (document.getElementById('req-department')?.value || state.userDepartment || '').trim();

    const baseCard = 'flex items-start p-3 border rounded-lg cursor-pointer transition-colors bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 opacity-75';
    if (reqLabel) reqLabel.className = (!isExt) ? 'flex items-start p-3 border rounded-lg cursor-pointer transition-colors bg-white dark:bg-gray-800 border-hotel-accent/60 shadow-sm' : baseCard;
    if (poLabel) poLabel.className = isPo ? 'flex items-start p-3 border rounded-lg cursor-pointer transition-colors bg-white dark:bg-gray-800 border-emerald-500/60 shadow-sm' : baseCard;
    if (svcLabel) svcLabel.className = isSvc ? 'flex items-start p-3 border rounded-lg cursor-pointer transition-colors bg-white dark:bg-gray-800 border-indigo-500/70 shadow-sm' : baseCard;

    if (svcWrap) svcWrap.classList.toggle('hidden', !isSvc);
    if (financialsBox) financialsBox.classList.toggle('hidden', !isExt);
    if (directWrap) directWrap.classList.toggle('hidden', !isPo);
    if (directCb && isPo) {
        directCb.checked = Boolean(dept && dept !== 'Store' && dept !== 'Purchasing');
    }
    const assetEl = document.getElementById('req-asset-ref');
    if (assetEl) assetEl.required = isSvc;

    document.querySelectorAll('#items-container .item-row').forEach(row => {
        const wrap = row.querySelector('.item-price-unknown-wrap');
        if (wrap) {
            wrap.classList.toggle('hidden', !isExt);
            wrap.classList.toggle('flex', isExt);
        }
        if (!isExt && row.dataset.priceUnknown === 'true') {
            handleItemPriceUnknownToggle(row, false);
        }
        syncRowPriceLock(row);
        validateRequestRowStock(row);
    });
    if (!isExt) {
        if (addVatCb) addVatCb.checked = false;
        if (taxInp) taxInp.value = 0;
        if (taxWrap) {
            taxWrap.classList.add('hidden');
            taxWrap.classList.remove('flex');
        }
        if (discInp) discInp.value = 0;
    } else if (taxWrap && addVatCb) {
        const defaultVat = Number(getHotelSettings().defaultTaxRate) > 0 ? Number(getHotelSettings().defaultTaxRate) : 15;
        if (taxInp && (!taxInp.value || Number(taxInp.value) === 0)) {
            taxInp.value = defaultVat;
        }
        taxWrap.classList.toggle('hidden', !addVatCb.checked);
        taxWrap.classList.toggle('flex', addVatCb.checked);
    }
    updateTotalCost();
}

export function updateTotalCost() {
    let unknownCount = 0;
    const items = Array.from(document.querySelectorAll('#items-container .item-row')).map(row => {
        const isUnknown = row.dataset.priceUnknown === 'true';
        if (isUnknown) unknownCount += 1;
        return {
            price: isUnknown ? 0 : (parseFloat(row.querySelector('.item-price')?.value) || 0),
            quantity: parseFloat(row.querySelector('.item-quantity')?.value) || 0
        };
    });
    const activeType = getSelectedRequestType();
    const isSvc = activeType === 'Service Order';
    const isPo = activeType === 'Purchase Order';
    const isExt = isPo || isSvc;
    const cfg = getHotelSettings();
    const defaultVatPct = Number(cfg.defaultTaxRate) > 0 ? Number(cfg.defaultTaxRate) : 15;
    const addVatCb = document.getElementById('req-add-vat-checkbox');
    const addVatMarked = Boolean(isExt && addVatCb && addVatCb.checked);
    const taxRateInp = document.getElementById('req-tax-rate');
    const vatRate = isExt ? (addVatMarked ? Math.max(0, Math.min(100, parseFloat(taxRateInp?.value) || defaultVatPct)) : defaultVatPct) : 0;
    const taxIncluded = Boolean(isExt && !addVatMarked);
    const discountAmount = isExt ? (parseFloat(document.getElementById('req-discount')?.value) || 0) : 0;
    const totals = computeRequestTotals({ items, taxRate: vatRate, discountAmount, taxIncluded });

    const taxWrap = document.getElementById('req-tax-rate-input-wrap');
    if (taxWrap) {
        taxWrap.classList.toggle('hidden', !addVatMarked);
        taxWrap.classList.toggle('flex', addVatMarked);
    }
    const vatStatusNote = document.getElementById('req-vat-status-note');
    const vatPctLabel = document.getElementById('req-vat-pct-label');
    if (vatPctLabel) vatPctLabel.textContent = String(defaultVatPct);
    const taxLabel = escapeHtml(cfg.taxLabel || 'VAT');

    const subEl = document.getElementById('req-subtotal-display');
    const taxEl = document.getElementById('req-tax-display');
    const grandEl = document.getElementById('total-cost-display');
    const unknownSuffix = unknownCount > 0 ? ` + ${unknownCount} quote TBD` : '';
    if (subEl) subEl.textContent = (totals.subtotal <= 0 && unknownCount > 0) ? `${unknownCount} item(s) Quote TBD` : `${money(totals.subtotal)}${unknownSuffix}`;
    if (taxEl) {
        taxEl.textContent = taxIncluded
            ? `Incl. ${totals.taxRate}% (${money(totals.taxAmount)})`
            : `+${money(totals.taxAmount)}`;
    }
    if (vatStatusNote) {
        if (addVatMarked) {
            vatStatusNote.className = 'text-[11px] text-amber-700 dark:text-amber-300 font-medium';
            vatStatusNote.textContent = `Marked: +${totals.taxRate}% ${cfg.taxLabel || 'VAT'} will be added on top of Subtotal.`;
        } else {
            vatStatusNote.className = 'text-[11px] text-emerald-700 dark:text-emerald-300 font-medium';
            vatStatusNote.textContent = `Unmarked (default): Prices already include ${defaultVatPct}% ${cfg.taxLabel || 'VAT'} (no extra ${taxLabel} added).`;
        }
    }
    if (grandEl) grandEl.textContent = (totals.totalCost <= 0 && unknownCount > 0) ? 'Quote TBD' : `${money(totals.totalCost)}${unknownSuffix}`;

    const hintEl = document.getElementById('req-budget-impact-hint');
    if (hintEl) {
        const directCbChecked = !isPo || Boolean(document.getElementById('req-for-dept-use')?.checked);
        const dept = (isPo && !directCbChecked) ? 'Store' : (document.getElementById('req-department')?.value || state.userDepartment || '');
        const impact = computeBudgetImpact({
            req: {
                department: dept,
                requestType: isSvc ? 'Service Order' : (isPo ? 'Purchase Order' : 'Requisition'),
                forDepartmentUse: directCbChecked,
                isRestockOrder: isPo && !directCbChecked,
                totalCost: totals.totalCost
            },
            budgets: state.budgetsCache,
            requests: state.allRequestsCache,
            hotelSettings: getHotelSettings()
        });
        if (impact.excludedAsStoreRestock) {
            hintEl.classList.remove('hidden');
            hintEl.className = 'pt-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300';
            hintEl.innerHTML = `<i class="fas fa-warehouse mr-1"></i> Central Store Restock — excluded from department budgets (charged when departments issue from Store).`;
        } else if (impact.hasBudget) {
            hintEl.classList.remove('hidden');
            if (impact.wouldExceed) {
                hintEl.className = 'pt-1 text-[11px] font-bold text-rose-600 dark:text-rose-400';
                hintEl.innerHTML = `<i class="fas fa-exclamation-triangle mr-1"></i> Exceeds ${escapeHtml(dept)} ${escapeHtml(impact.period)} budget by ${money(impact.exceededBy)}!`;
            } else {
                hintEl.className = 'pt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400';
                hintEl.innerHTML = `<i class="fas fa-wallet mr-1"></i> ${escapeHtml(dept)} budget remaining after request: ${money(impact.remainingAfter)}${unknownCount > 0 ? ' (excl. unpriced items)' : ''}`;
            }
        } else {
            hintEl.classList.add('hidden');
            hintEl.innerHTML = '';
        }
    }
}

// ============================================================================
// Dashboard Rendering
// ============================================================================

function syncDashboardPeriodBar() {
    const canSwitchScope = canUserViewAllRequests(state.userRole);
    if (!canSwitchScope) state.dashboardPeriod = 'month';
    const isMonthly = state.dashboardPeriod !== 'range';
    const monthName = new Date().toLocaleString('default', { month: 'long', year: 'numeric' });
    const badge = document.getElementById('dashboard-period-badge');
    const note = document.getElementById('dashboard-period-note');
    const toggleWrap = document.getElementById('dashboard-period-toggle-wrap');
    const rangeControls = document.getElementById('dashboard-range-controls');
    if (badge) {
        const showEc = getHotelSettings().showEthiopianCalendar !== false;
        const lang = state.uiLang || 'en';
        const ecSuffix = showEc ? ` · ${formatEthiopianDate(new Date(), { lang })}` : '';
        if (isMonthly) {
            badge.innerHTML = `<i class="fas fa-calendar-alt mr-1.5"></i> ${escapeHtml(monthName + ecSuffix)}`;
        } else if (state.dashboardRangeLoaded && state.dashboardRangeFrom && state.dashboardRangeTo) {
            badge.innerHTML = `<i class="fas fa-calendar-week mr-1.5"></i> ${escapeHtml(state.dashboardRangeFrom)} → ${escapeHtml(state.dashboardRangeTo)}`;
        } else {
            badge.innerHTML = `<i class="fas fa-calendar-week mr-1.5"></i> Select Date Range`;
        }
    }
    if (note) {
        note.textContent = isMonthly
            ? 'Dashboard counts reset on the 1st of every month (pick Date Range for history).'
            : (state.dashboardRangeLoaded
                ? `Showing bounded records (${state.dashboardRangeFrom} to ${state.dashboardRangeTo}${state.dashboardRangeCapped ? ', capped at ' + SPARK_QUERY_LIMITS.DASHBOARD_RANGE : ''}).`
                : 'Select From & To dates and click Load to query Firestore for that range.');
    }
    if (rangeControls) {
        rangeControls.classList.toggle('hidden', isMonthly || !canSwitchScope);
        rangeControls.classList.toggle('flex', !isMonthly && canSwitchScope);
    }
    if (toggleWrap) {
        toggleWrap.classList.toggle('hidden', !canSwitchScope);
        toggleWrap.classList.toggle('inline-flex', canSwitchScope);
        document.querySelectorAll('.dashboard-scope-btn').forEach(btn => {
            const active = btn.dataset.scope === (isMonthly ? 'month' : 'range');
            btn.className = active
                ? 'dashboard-scope-btn px-2.5 py-1 rounded-md font-semibold bg-hotel-primary text-white transition-colors'
                : 'dashboard-scope-btn px-2.5 py-1 rounded-md font-semibold text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors';
        });
    }
}

export function getDashboardScopedRequests(requests = state.allRequestsCache || []) {
    syncDashboardPeriodBar();
    const list = Array.isArray(requests) ? requests : [];
    const canSwitchScope = canUserViewAllRequests(state.userRole);
    if (canSwitchScope && state.dashboardPeriod === 'range') {
        if (!state.dashboardRangeLoaded || !state.dashboardRangeFrom || !state.dashboardRangeTo) {
            return [];
        }
        return filterRequestsByDateRange(
            state.dashboardRangeCache && state.dashboardRangeCache.length > 0 ? state.dashboardRangeCache : list,
            state.dashboardRangeFrom,
            state.dashboardRangeTo
        );
    }
    return filterRequestsByMonth(list, new Date());
}

export function renderDashboard(requests, filterStatus = null) {
    const tableBody = document.getElementById('dashboard-requests-table');
    const emptyState = document.getElementById('dashboard-requests-empty');
    if (!tableBody || !emptyState) return;

    const scopedRequests = getDashboardScopedRequests(requests);
    let requestsToDisplay = scopedRequests;
    if (filterStatus) {
        requestsToDisplay = scopedRequests.filter(req => req.status === filterStatus);
        document.getElementById('clear-dashboard-filter-btn').classList.remove('hidden');
    } else {
        requestsToDisplay = scopedRequests.slice(0, 5);
        document.getElementById('clear-dashboard-filter-btn').classList.add('hidden');
    }

    if (requestsToDisplay.length === 0) {
        tableBody.innerHTML = '';
        emptyState.classList.remove('hidden');
    } else {
        emptyState.classList.add('hidden');
        tableBody.innerHTML = requestsToDisplay.map(req => `
            <tr class="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors view-request-btn cursor-pointer" data-id="${escapeHtml(req.id)}" title="Click to view request details">
                <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-300" data-label="Request ID">${escapeHtml(req.id.substring(0, 8))}...</td>
                <td class="px-6 py-4 whitespace-nowrap text-gray-800 dark:text-gray-200" data-label="Department">${escapeHtml(req.department)}</td>
                <td class="px-6 py-4 whitespace-nowrap text-gray-800 dark:text-gray-200" data-label="Items">${(req.items || []).length} items</td>
                <td class="px-6 py-4 whitespace-nowrap" data-label="Status">${getStatusBadge(req.status)}</td>
            </tr>
        `).join('');
    }
}

export function renderDashboardCharts(requests) {
    const statusCanvas = document.getElementById('requestsStatusChart');
    if (!statusCanvas) return;
    const statusCtx = statusCanvas.getContext('2d');
    const scopedRequests = getDashboardScopedRequests(requests);
    const statusCounts = scopedRequests.reduce((acc, req) => {
        acc[req.status] = (acc[req.status] || 0) + 1;
        return acc;
    }, {});

    if (state.requestsStatusChart) state.requestsStatusChart.destroy();
    state.requestsStatusChart = new Chart(statusCtx, {
        type: 'doughnut',
        data: {
            labels: ['Approved', 'Pending', 'Rejected'],
            datasets: [{
                data: [statusCounts.Approved || 0, statusCounts.Pending || 0, statusCounts.Rejected || 0],
                backgroundColor: ['#48BB78', '#ECC94B', '#F56565'],
                hoverOffset: 4
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { color: document.documentElement.classList.contains('dark') ? '#e2e8f0' : '#4a5568' }
                }
            }
        }
    });

    // Requests Over Time Chart (Bar)
    const timeCanvas = document.getElementById('requestsOverTimeChart');
    if (!timeCanvas) return;
    const timeCtx = timeCanvas.getContext('2d');
    const labels = [];
    const data = [];
    const today = new Date();
    for (let i = 11; i >= 0; i--) {
        const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
        labels.push(d.toLocaleString('default', { month: 'short', year: 'numeric' }));
        data.push(0);
    }
    requests.forEach(req => {
        if (req.createdAt && typeof req.createdAt.toDate === 'function') {
            const reqDate = req.createdAt.toDate();
            const monthYear = reqDate.toLocaleString('default', { month: 'short', year: 'numeric' });
            const index = labels.indexOf(monthYear);
            if (index !== -1) data[index]++;
        }
    });

    if (state.requestsOverTimeChart) state.requestsOverTimeChart.destroy();
    const isDark = document.documentElement.classList.contains('dark');
    state.requestsOverTimeChart = new Chart(timeCtx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Requests',
                data: data,
                backgroundColor: '#4299e1',
                borderColor: '#2b6cb0',
                borderWidth: 1,
                borderRadius: 5,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { color: isDark ? '#e2e8f0' : '#4a5568' },
                    grid: { color: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)' }
                },
                x: {
                    ticks: { color: isDark ? '#e2e8f0' : '#4a5568' },
                    grid: { color: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)' }
                }
            },
            plugins: {
                legend: { labels: { color: isDark ? '#e2e8f0' : '#4a5568' } }
            }
        }
    });
}

export function updateStats(requests, inventory) {
    if (requests) {
        const scopedRequests = getDashboardScopedRequests(requests);
        document.getElementById('stats-pending').textContent = scopedRequests.filter(r =>
            r.status === 'Pending' || r.status === 'Amendment Pending' || r.status === 'Qty Consent Pending'
        ).length;
        document.getElementById('stats-approved').textContent = scopedRequests.filter(r => r.status === 'Approved').length;
        document.getElementById('stats-rejected').textContent = scopedRequests.filter(r => r.status === 'Rejected').length;
    }
    if (inventory) {
        const isHotelWide = hasHotelWideStockVisibility(state.userRole);
        const scopedLow = getScopedLowStockItems(inventory);
        document.getElementById('stats-low-stock').textContent = scopedLow.length;
        const scopeEl = document.getElementById('stats-low-stock-scope');
        if (scopeEl) {
            scopeEl.textContent = isHotelWide
                ? 'All Store SKUs'
                : `${state.userDepartment || 'My'} Dept Only`;
        }
    }
}

// ============================================================================
// My Requests Rendering
// ============================================================================

export function renderMyRequests(requests, searchTerm = '') {
    const tableBody = document.getElementById('my-requests-table');
    const tableWrap = document.getElementById('my-requests-table-wrap');
    const emptyState = document.getElementById('my-requests-empty');
    const datePrompt = document.getElementById('my-requests-date-prompt');
    const rangeStatus = document.getElementById('my-requests-range-status');
    const paginationEl = document.getElementById('my-requests-pagination');
    if (!tableBody || !emptyState) return;

    const allCountEl = document.getElementById('count-all-requests');
    const reqCountEl = document.getElementById('count-req-requests');
    const poCountEl = document.getElementById('count-po-requests');
    const svcCountEl = document.getElementById('count-service-requests');

    if (!state.myRequestsRangeLoaded) {
        tableBody.innerHTML = '';
        if (datePrompt) datePrompt.classList.remove('hidden');
        if (tableWrap) tableWrap.classList.add('hidden');
        emptyState.classList.add('hidden');
        if (paginationEl) paginationEl.innerHTML = '';
        if (rangeStatus) rangeStatus.textContent = 'Select a date range to load records';
        if (allCountEl) allCountEl.textContent = '0';
        if (reqCountEl) reqCountEl.textContent = '0';
        if (poCountEl) poCountEl.textContent = '0';
        if (svcCountEl) svcCountEl.textContent = '0';
        return;
    }

    if (datePrompt) datePrompt.classList.add('hidden');
    if (tableWrap) tableWrap.classList.remove('hidden');

    let baseRequests = (state.myRequestsRangeCache && state.myRequestsRangeCache.length > 0)
        ? state.myRequestsRangeCache
        : (Array.isArray(requests) && requests !== state.allRequestsCache ? requests : []);
    const canViewAll = canUserViewAllRequests(state.userRole);
    if (!canViewAll) {
        baseRequests = baseRequests.filter(r => r.createdBy === state.userId);
    }

    if (rangeStatus) {
        const capNote = state.myRequestsRangeCapped ? ` (max ${SPARK_QUERY_LIMITS.MY_REQUESTS_RANGE} limit reached — narrow dates for full list)` : '';
        rangeStatus.textContent = `${baseRequests.length} record(s) loaded for ${state.myRequestsRangeFrom} → ${state.myRequestsRangeTo}${capNote}`;
    }

    const isPO = (req) => {
        if (req.requestType === 'purchase' || req.requestType === 'Purchase Order') return true;
        if (req.requestType === 'requisition' || req.requestType === 'Requisition') return false;
        return req.department === 'Store' || req.department === 'Purchasing' || req.isRestockOrder === true;
    };

    // Update filter counts across Flow A (Requisition), Flow B (PO), Flow C (Service)
    const allCount = baseRequests.length;
    const svcCount = baseRequests.filter(r => isServiceRequest(r)).length;
    const poCount = baseRequests.filter(r => isPurchaseRequest(r)).length;
    const reqCount = allCount - poCount - svcCount;

    if (allCountEl) allCountEl.textContent = allCount;
    if (reqCountEl) reqCountEl.textContent = reqCount;
    if (poCountEl) poCountEl.textContent = poCount;
    if (svcCountEl) svcCountEl.textContent = svcCount;

    // Filter by active flow + archive toggle
    const showArchived = document.getElementById('my-requests-show-archived')?.checked === true;
    let displayRequests = showArchived ? baseRequests : baseRequests.filter(r => r.archived !== true);
    if (state.requestFlowFilter === 'requisition') {
        displayRequests = displayRequests.filter(r => !isExternalOrder(r));
    } else if (state.requestFlowFilter === 'purchase') {
        displayRequests = displayRequests.filter(r => isPurchaseRequest(r));
    } else if (state.requestFlowFilter === 'service') {
        displayRequests = displayRequests.filter(r => isServiceRequest(r));
    }

    const paymentFilter = document.getElementById('my-requests-payment-filter')?.value || '';
    if (paymentFilter) {
        displayRequests = displayRequests.filter(r => matchesPaymentStatusFilter(r, paymentFilter));
    }

    if (searchTerm) {
        const lc = searchTerm.toLowerCase();
        displayRequests = displayRequests.filter(req =>
            (req.requestNumber && req.requestNumber.toLowerCase().includes(lc)) ||
            (req.id && req.id.toLowerCase().includes(lc)) ||
            (req.department && req.department.toLowerCase().includes(lc)) ||
            (req.items && req.items.some(item => item.name && item.name.toLowerCase().includes(lc))) ||
            (req.status && req.status.toLowerCase().includes(lc)) ||
            (req.priority && req.priority.toLowerCase().includes(lc)) ||
            (req.requestType && req.requestType.toLowerCase().includes(lc)) ||
            (req.supplier && req.supplier.toLowerCase().includes(lc)) ||
            (req.orderRef && req.orderRef.toLowerCase().includes(lc)) ||
            (req.createdByEmail && req.createdByEmail.toLowerCase().includes(lc))
        );
    }

    if (displayRequests.length === 0) {
        tableBody.innerHTML = '';
        emptyState.classList.remove('hidden');
        renderTablePaginationBar('my-requests-pagination', {
            page: 1,
            pageSize: state.myRequestsUiPageSize,
            totalItems: 0,
            tableKey: 'my-requests',
            hasMoreCloud: false
        });
    } else {
        emptyState.classList.add('hidden');
        const pageSize = state.myRequestsUiPageSize || 25;
        const totalPages = Math.max(1, Math.ceil(displayRequests.length / pageSize));
        state.myRequestsUiPage = Math.min(Math.max(1, state.myRequestsUiPage || 1), totalPages);
        const startIdx = (state.myRequestsUiPage - 1) * pageSize;
        const pageRequests = displayRequests.slice(startIdx, startIdx + pageSize);

        tableBody.innerHTML = pageRequests.map(req => {
            const svc = isServiceRequest(req);
            const po = isPurchaseRequest(req);
            const typeBadge = svc
                ? '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700" title="Service / Maintenance Work Order (No Store Stock)"><i class="fas fa-tools mr-1"></i>Service</span>'
                : (po
                    ? '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700" title="Vendor Purchase Order (Stock In)"><i class="fas fa-truck-loading mr-1"></i>Purchase</span>'
                    : '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 border border-blue-300 dark:border-blue-700" title="Department Requisition (Stock Out)"><i class="fas fa-hand-holding-box mr-1"></i>Requisition</span>');

            const rejectedNote = Array.isArray(req.rejectedItems) && req.rejectedItems.length > 0
                ? `<div class="text-[10px] text-rose-600 dark:text-rose-400 font-semibold">${req.rejectedItems.length} item(s) rejected</div>`
                : '';
            const itemsSummary = req.items && req.items.length > 0
                ? `${req.items.map(i => `${Number(i.quantity || 0)}x ${i.name}`).slice(0, 2).join(', ')}${req.items.length > 2 ? ` (+${req.items.length - 2})` : ''}`
                : 'No items';

            const effectiveCost = getEffectiveRequestCost(req);
            const origCost = req.estimatedTotalCost !== undefined && req.estimatedTotalCost !== null
                ? Number(req.estimatedTotalCost)
                : Number(req.totalCost || 0);
            const hasDiffCost = Math.abs(effectiveCost - origCost) > 0.01;
            const costCellHtml = (req.hasUnquotedItems && effectiveCost <= 0)
                ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 text-[10px] font-bold">Quote TBD</span>'
                : (hasDiffCost
                    ? `<div>${money(effectiveCost)}</div><div class="text-[10px] text-gray-400 font-normal line-through">Est: ${money(origCost)}</div>`
                    : `${money(effectiveCost)}`);
            const apSummary = isApTrackablePO(req) ? computePaymentSummary(req) : null;
            const apBalanceNote = apSummary && apSummary.balanceDue > 0.009
                ? `<div class="text-[10px] font-semibold ${apSummary.isOverdue ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-300'}">Due: ${money(apSummary.balanceDue)}</div>`
                : '';
            const creditBadgeRow = buildCreditBadgeHtml(req, apSummary, { compact: true });
            const apBadgeRow = (apSummary || creditBadgeRow) ? `<div class="mt-1 flex flex-wrap gap-1">${creditBadgeRow}${apSummary ? buildApBadgeHtml(apSummary, { compact: true }) : ''}</div>` : '';

            const viewBtn = `<button class="view-request-btn px-2.5 py-1 bg-hotel-accent hover:bg-blue-600 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm mr-1.5" data-id="${escapeHtml(req.id)}"><i class="fas fa-eye mr-1"></i>View</button>`;

            let contextualAction = '';
            const hasUnissuedPOItems = po && ['Partially Received', 'Received', 'Partially Issued'].includes(req.status) &&
                (req.items || []).some(it => Number(it.receivedQuantity || 0) > (Number(it.issuedQuantity || 0) + 0.0001));

            if (req.status === 'Pending' && (req.createdBy === state.userId || hasPermission(state.userRole, 'cancel_any_request'))) {
                contextualAction = `<button type="button" class="cancel-request-btn px-2 py-1 border border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded text-xs transition-colors inline-flex items-center" data-id="${escapeHtml(req.id)}" title="Cancel Pending Request"><i class="fas fa-ban mr-1"></i>Cancel</button>`;
            } else if (!po && !svc) {
                // Flow A: Requisition
                if ((req.status === 'Approved' || req.status === 'Partially Issued')) {
                    const sivBtn = req.status === 'Partially Issued'
                        ? `<button type="button" class="download-siv-pdf-btn px-2 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm mr-1" data-id="${escapeHtml(req.id)}" title="Download Store Issue Voucher (SIV) PDF"><i class="fas fa-dolly mr-1"></i>SIV</button>`
                        : '';
                    if (hasPermission(state.userRole, 'issue_store_stock')) {
                        contextualAction = `${sivBtn}<button class="issue-req-btn px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm" data-id="${escapeHtml(req.id)}" title="Issue items to department (decreases store stock)"><i class="fas fa-hand-holding-box mr-1"></i>Issue Items</button>`;
                    } else {
                        contextualAction = `${sivBtn}<span class="text-xs text-amber-700 dark:text-amber-400 italic">Awaiting Storekeeper</span>`;
                    }
                } else if (req.status === 'Issued') {
                    contextualAction = `<button type="button" class="download-siv-pdf-btn px-2 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm mr-1.5" data-id="${escapeHtml(req.id)}" title="Download Store Issue Voucher (SIV) PDF"><i class="fas fa-dolly mr-1"></i>SIV</button><span class="text-xs font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center"><i class="fas fa-check-double mr-1"></i>Issued</span>`;
                }
            } else {
                // Flow B: Purchase Order
                if (req.status === 'Approved') {
                    if (hasPermission(state.userRole, 'place_purchase_orders')) {
                        contextualAction = `<button class="order-po-btn px-2.5 py-1 bg-purple-600 hover:bg-purple-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm" data-id="${escapeHtml(req.id)}" title="Assign vendors & place order"><i class="fas fa-shopping-cart mr-1"></i>Place Order</button>`;
                    } else {
                        contextualAction = `<span class="text-xs text-purple-700 dark:text-purple-400 italic">Awaiting Purchasing</span>`;
                    }
                } else if (req.status === 'Qty Consent Pending') {
                    const canRespondShortage = req.createdBy === state.userId || hasPermission(state.userRole, 'override_qty_consent');
                    const canCancelShortage = req.createdBy === state.userId || hasPermission(state.userRole, 'cancel_any_request');
                    if (canRespondShortage) {
                        contextualAction = `<div class="inline-flex flex-wrap gap-1 justify-end">
                            <button type="button" class="accept-qty-shortage-btn px-2.5 py-1 bg-orange-600 hover:bg-orange-700 text-white rounded text-xs font-semibold transition-colors inline-flex items-center shadow-sm" data-id="${escapeHtml(req.id)}" title="${escapeHtml(req.shortageReason || 'Accept reduced quantity')}"><i class="fas fa-check mr-1"></i>Accept Qty</button>
                            <button type="button" class="decline-qty-shortage-btn px-2 py-1 border border-amber-400 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded text-xs transition-colors inline-flex items-center" data-id="${escapeHtml(req.id)}" title="Decline partial qty & keep waiting for full qty">Hold</button>
                            ${canCancelShortage ? `<button type="button" class="cancel-request-btn px-2 py-1 border border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded text-xs transition-colors inline-flex items-center" data-id="${escapeHtml(req.id)}" title="Cancel request">Cancel</button>` : ''}
                        </div>`;
                    } else {
                        contextualAction = `<span class="text-xs text-orange-700 dark:text-orange-300 font-semibold italic">Awaiting Dept Qty Consent</span>`;
                    }
                } else if (req.status === 'Amendment Pending') {
                    contextualAction = `<span class="text-xs text-amber-700 dark:text-amber-300 font-semibold italic">Awaiting Price Approval</span>`;
                } else if (req.status === 'Ordered' || req.status === 'Partially Received') {
                    if (svc) {
                        if (req.createdBy === state.userId || hasPermission(state.userRole, 'complete_service_orders')) {
                            contextualAction = `<button type="button" class="complete-service-btn px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm" data-id="${escapeHtml(req.id)}" title="Sign off completed service & issue JCC"><i class="fas fa-check-circle mr-1"></i>Complete / JCC</button>`;
                        } else {
                            contextualAction = `<span class="text-xs text-indigo-700 dark:text-indigo-300 italic">Service In Progress</span>`;
                        }
                    } else if (hasPermission(state.userRole, 'receive_po_goods')) {
                        contextualAction = `<button class="receive-po-goods-btn px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm" data-id="${escapeHtml(req.id)}" title="Receive goods into store (increases stock)"><i class="fas fa-truck-loading mr-1"></i>Receive Goods</button>`;
                    } else {
                        contextualAction = `<span class="text-xs text-blue-700 dark:text-blue-400 italic">Awaiting Delivery</span>`;
                    }
                } else if (req.status === 'Completed' && svc) {
                    contextualAction = `<button type="button" class="download-jcc-pdf-btn px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm" data-id="${escapeHtml(req.id)}" title="Download Job Completion Certificate PDF"><i class="fas fa-certificate mr-1"></i>JCC</button>`;
                } else if (req.status === 'Received' || req.status === 'Partially Issued' || req.status === 'Issued') {
                    const grnBtn = `<button type="button" class="download-grn-pdf-btn px-2 py-1 bg-teal-600 hover:bg-teal-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm mr-1" data-id="${escapeHtml(req.id)}" title="Download Goods Received Note PDF"><i class="fas fa-clipboard-check mr-1"></i>GRN</button>`;
                    const issueDeptBtn = (hasUnissuedPOItems && hasPermission(state.userRole, 'issue_store_stock') && req.department !== 'Store' && req.department !== 'Purchasing')
                        ? `<button type="button" class="issue-req-btn px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs transition-colors inline-flex items-center shadow-sm" data-id="${escapeHtml(req.id)}" title="Issue delivered items directly to ${escapeHtml(req.department)}"><i class="fas fa-hand-holding-box mr-1"></i>Issue to Dept</button>`
                        : (req.status === 'Issued'
                            ? `<span class="text-xs font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center"><i class="fas fa-check-double mr-1"></i>Issued</span>`
                            : '');
                    contextualAction = `${grnBtn}${issueDeptBtn}`;
                }
            }

            return `
                <tr class="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                    <td class="px-4 py-3 whitespace-nowrap text-xs text-gray-600 dark:text-gray-300">
                        <div>${req.createdAt?.toDate ? escapeHtml(req.createdAt.toDate().toLocaleDateString()) : 'N/A'}</div>
                        <div class="font-mono text-[10px] text-gray-400">${escapeHtml(getDisplayRequestRef(req))}${req.archived === true ? ' &bull; ARC' : ''}</div>
                    </td>
                    <td class="px-4 py-3 whitespace-nowrap">
                        ${typeBadge}
                    </td>
                    <td class="px-4 py-3 whitespace-nowrap">
                        <div class="font-medium text-gray-900 dark:text-gray-100">${escapeHtml(req.department)}</div>
                        <div class="text-[11px] text-gray-500 dark:text-gray-400 truncate max-w-[140px]" title="${escapeHtml(req.createdByEmail || '')}">${escapeHtml(req.createdByEmail || '')}</div>
                    </td>
                    <td class="px-4 py-3 text-xs text-gray-700 dark:text-gray-300 max-w-[180px]" title="${escapeHtml(itemsSummary)}">
                        <div class="truncate">${escapeHtml(itemsSummary)}</div>
                        ${rejectedNote}
                    </td>
                    <td class="px-4 py-3 whitespace-nowrap text-xs font-bold text-gray-900 dark:text-gray-100">
                        ${costCellHtml}${apBalanceNote}
                    </td>
                    <td class="px-4 py-3 whitespace-nowrap text-xs">
                        <span class="font-semibold text-gray-700 dark:text-gray-300">${escapeHtml(req.priority)}</span>
                    </td>
                    <td class="px-4 py-3 whitespace-nowrap">
                        ${getStatusBadge(req.status)}${apBadgeRow}
                    </td>
                    <td class="px-4 py-3 whitespace-nowrap text-xs">
                        <div class="flex items-center">
                            ${viewBtn}
                            ${contextualAction}
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
        renderTablePaginationBar('my-requests-pagination', {
            page: state.myRequestsUiPage,
            pageSize,
            totalItems: displayRequests.length,
            tableKey: 'my-requests',
            hasMoreCloud: false
        });
    }
}

// ============================================================================
// Approvals Rendering
// ============================================================================

export function renderApprovals(requests) {
    const container = document.getElementById('approval-cards-container');
    const emptyState = document.getElementById('approvals-empty');
    if (!container || !emptyState) return;

    const pending = (requests || []).filter(r => isRequestInApprovalsQueue(state.userRole, r));
    if (pending.length === 0) {
        container.innerHTML = '';
        emptyState.classList.remove('hidden');
    } else {
        emptyState.classList.add('hidden');
        container.innerHTML = pending.map(req => {
            try {
            const isPO = isPurchaseRequest(req);
            const isQtyConsent = req.status === 'Qty Consent Pending';
            const isAmendment = req.status === 'Amendment Pending';
            const effectiveCost = getEffectiveRequestCost(req);
            const origCost = req.estimatedTotalCost !== undefined && req.estimatedTotalCost !== null
                ? Number(req.estimatedTotalCost)
                : effectiveCost;

            if (isQtyConsent) {
                const requestedByEmail = state.allUsersCache.find(u => u.id === req.createdBy)?.email || req.createdByEmail || 'N/A';
                const canCancelShortage = req.createdBy === state.userId || hasPermission(state.userRole, 'cancel_any_request');
                const qtyItemsHtml = (req.items || []).map(it => {
                    const origQ = Number(it.originalRequestedQuantity ?? it.quantity ?? 0);
                    const newQ = Number(it.quantity ?? 0);
                    const isNotBought = Boolean(it.notPurchased);
                    const changed = isNotBought || Math.abs(origQ - newQ) > 0.0001;
                    return `<li class="flex flex-wrap justify-between gap-2 text-xs py-1 border-b border-orange-100 dark:border-orange-900/40 last:border-0 ${isNotBought ? 'opacity-65' : ''}">
                        <span class="font-medium text-gray-800 dark:text-gray-200">${isNotBought ? `<span class="line-through text-gray-500">${escapeHtml(it.name || 'Item')}</span> <span class="ml-1 px-1 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200 text-[9px] font-bold uppercase">Not Bought</span>` : escapeHtml(it.name || 'Item')}</span>
                        <span class="${isNotBought ? 'font-bold text-rose-600 dark:text-rose-400' : (changed ? 'font-bold text-orange-700 dark:text-orange-300' : 'text-gray-600 dark:text-gray-300')}">${isNotBought ? `0 / ${origQ} ${escapeHtml(formatUnitLabel(it.originalUnit || it.unit || 'Pcs'))}` : `${changed ? `${newQ} / ${origQ}` : newQ} ${escapeHtml(formatUnitLabel(it.unit || 'Pcs'))} @ ${money(Number(it.price || 0))}`}</span>
                    </li>`;
                }).join('');
                return `
                    <div class="approval-card border-2 border-orange-300 dark:border-orange-700 rounded-lg overflow-hidden bg-white dark:bg-gray-800 hover:shadow-md transition-shadow duration-200" data-id="${escapeHtml(req.id)}">
                        <div class="bg-orange-50 dark:bg-orange-950/30 px-4 py-3 flex flex-wrap justify-between items-center gap-2 border-b border-orange-200 dark:border-orange-800">
                            <div class="flex flex-wrap items-center gap-2 min-w-0">
                                <span class="font-bold text-gray-900 dark:text-gray-100">${escapeHtml(req.department)}</span>
                                <span class="font-mono text-xs text-gray-500">${escapeHtml(getDisplayRequestRef(req))}</span>
                                <span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-orange-100 text-orange-900 dark:bg-orange-900/60 dark:text-orange-200 border border-orange-400 dark:border-orange-600"><i class="fas fa-balance-scale-right mr-1"></i>Partial Qty / Cash Shortage Consent</span>
                            </div>
                            <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600 dark:text-gray-300 min-w-0">
                                <span class="break-all">Requested by: <strong>${escapeHtml(requestedByEmail)}</strong></span>
                                <span>•</span>
                                <span>Required: <strong>${escapeHtml(req.requiredBy || 'N/A')}</strong></span>
                                <span>•</span>
                                <span class="px-2 py-0.5 text-xs rounded-full bg-orange-200 text-orange-900 dark:bg-orange-800 dark:text-orange-100 font-semibold">${escapeHtml(req.priority)}</span>
                            </div>
                        </div>
                        <div class="p-4 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                            <div class="lg:col-span-5">
                                <h4 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1.5">Proposed Quantities vs Approved</h4>
                                <ul class="bg-orange-50/40 dark:bg-gray-750/60 rounded-md px-3 py-1.5 border border-orange-200/70 dark:border-orange-900/40 max-h-56 overflow-y-auto">${qtyItemsHtml}</ul>
                                <p class="font-extrabold text-sm text-gray-900 dark:text-gray-100 mt-2">
                                    Proposed Total: <span>${money(effectiveCost)}</span>
                                    ${req.originalApprovedTotalCost !== undefined && Math.abs(Number(req.originalApprovedTotalCost) - effectiveCost) > 0.01 ? `<span class="ml-1.5 text-xs font-normal text-gray-400 line-through">Approved: ${money(req.originalApprovedTotalCost)}</span>` : ''}
                                </p>
                            </div>
                            <div class="lg:col-span-3 text-xs space-y-1 text-gray-700 dark:text-gray-300">
                                <h4 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">Shortage Notice</h4>
                                ${req.shortageSummary ? `<div><strong>Summary:</strong> ${escapeHtml(req.shortageSummary)}</div>` : ''}
                                ${req.shortageReason ? `<div><strong>Reason:</strong> <em>${escapeHtml(req.shortageReason)}</em></div>` : ''}
                                ${req.supplier ? `<div><strong>Vendor(s):</strong> ${escapeHtml(req.supplier)}</div>` : ''}
                                ${req.shortageProposedByEmail ? `<div class="text-[11px] text-gray-500">Reported by ${escapeHtml(req.shortageProposedByEmail)}</div>` : ''}
                                ${req.requiresPriceAmendmentAfterConsent ? `<div class="mt-1 p-1.5 rounded bg-amber-100 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-[11px] font-semibold"><i class="fas fa-exclamation-triangle mr-1"></i>After accepting qty, price increase also awaits GM quote approval.</div>` : ''}
                            </div>
                            <div class="lg:col-span-4 space-y-2">
                                <h4 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">GM / Department Consent Decision</h4>
                                <p class="text-[11px] text-gray-500 dark:text-gray-400">Accepting reduced qty immediately moves this PO to <strong>${req.requiresPriceAmendmentAfterConsent ? 'Amendment Pending' : 'Ordered'}</strong>.</p>
                                <div class="flex flex-wrap gap-2">
                                    <button type="button" data-id="${escapeHtml(req.id)}" class="accept-qty-shortage-btn flex-1 px-3 py-2 bg-orange-600 hover:bg-orange-700 text-white rounded-md text-sm font-semibold transition-colors shadow-sm"><i class="fas fa-check mr-1"></i>Accept Qty</button>
                                    <button type="button" data-id="${escapeHtml(req.id)}" class="decline-qty-shortage-btn flex-1 px-3 py-2 bg-amber-100 hover:bg-amber-200 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100 rounded-md text-sm font-semibold transition-colors"><i class="fas fa-pause mr-1"></i>Hold (Full)</button>
                                </div>
                                <div class="flex flex-wrap gap-2">
                                    <button type="button" data-id="${escapeHtml(req.id)}" class="view-request-btn flex-1 px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-md text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700"><i class="fas fa-eye mr-1"></i>View Details</button>
                                    ${canCancelShortage ? `<button type="button" data-id="${escapeHtml(req.id)}" class="cancel-request-btn px-3 py-1.5 border border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md text-xs font-semibold"><i class="fas fa-ban mr-1"></i>Cancel</button>` : ''}
                                </div>
                            </div>
                        </div>
                    </div>
                `;
            }

            const isSvc = isServiceRequest(req);
            const isMdStage = req.status === 'MD Approval Pending';
            const tier1Lim = Number(getHotelSettings().approvalTier1Max || 0);
            const willTriggerMd = !isMdStage && needsMdSecondStageApproval(req, tier1Lim) && normalizeRole(state.userRole) !== 'System Administrator';
            const rfqEval = isExternalOrder(req) ? evaluateRfqCompliance(req, getHotelSettings().rfqThresholdAmount) : null;
            const mdBadgeHtml = isMdStage
                ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-fuchsia-100 text-fuchsia-900 dark:bg-fuchsia-900/60 dark:text-fuchsia-200 border border-fuchsia-400 dark:border-fuchsia-600"><i class="fas fa-user-shield mr-1"></i>Tier-2 MD Sign-Off${req.gmApprovedByEmail ? ` (GM: ${escapeHtml(req.gmApprovedByEmail.split('@')[0])})` : ''}</span>`
                : (willTriggerMd
                    ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-fuchsia-50 text-fuchsia-800 dark:bg-fuchsia-950/40 dark:text-fuchsia-200 border border-fuchsia-300 dark:border-fuchsia-700" title="Above Tier-1 limit (${money(tier1Lim)}) — routes to MD/Admin after GM sign-off"><i class="fas fa-layer-group mr-1"></i>2-Stage Approval</span>`
                    : '');
            const rfqBadgeHtml = rfqEval?.required && !rfqEval?.isCompliant
                ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-400 dark:border-amber-600" title="Order >= ${money(rfqEval.threshold)} — attach at least 2 competing quotes"><i class="fas fa-balance-scale mr-1"></i>Needs 3-Quote RFQ (${rfqEval.quoteCount})</span>`
                : (rfqEval && rfqEval.quoteCount >= 2
                    ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200 border border-sky-300 dark:border-sky-700"><i class="fas fa-balance-scale mr-1"></i>RFQ ${rfqEval.quoteCount} Quotes</span>`
                    : '');
            const typeBanner = isAmendment
                ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-400 dark:border-amber-600"><i class="fas fa-file-invoice-dollar mr-1"></i>${isSvc ? 'Service Quote Amendment Approval' : 'PO Price Amendment Approval'}</span>`
                : (isSvc
                    ? '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200 border border-indigo-300 dark:border-indigo-700"><i class="fas fa-tools mr-1"></i>Service / Maintenance (No Store Stock)</span>'
                    : (isPO
                        ? '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200 border border-emerald-300 dark:border-emerald-700"><i class="fas fa-truck-loading mr-1"></i>Purchase Order (External Vendor)</span>'
                        : '<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200 border border-blue-300 dark:border-blue-700"><i class="fas fa-hand-holding-box mr-1"></i>Dept Requisition (Store Stock Out)</span>'));
            const serviceMetaBox = isSvc
                ? `<div class="mt-2 p-2 rounded bg-indigo-50/80 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 text-[11px] text-indigo-950 dark:text-indigo-200 space-y-0.5">
                       <div><strong>${escapeHtml(req.serviceCategory || 'Service')}</strong> &bull; ${escapeHtml(req.serviceType || 'Maintenance')}</div>
                       <div><strong>Asset / Ref:</strong> ${escapeHtml(req.assetReference || 'N/A')}${req.supplier ? ` &nbsp;|&nbsp; <strong>Provider:</strong> ${escapeHtml(req.supplier)}` : ''}</div>
                       ${req.inclusions ? `<div><strong>Inclusions:</strong> ${escapeHtml(req.inclusions)}</div>` : ''}
                       ${req.nextServiceDue ? `<div><strong>Renewal / Next Due:</strong> ${escapeHtml(req.nextServiceDue)}</div>` : ''}
                   </div>`
                : '';

            const itemsChecklist = (req.items || []).map((i, idx) => {
                const isNotBought = Boolean(i.notPurchased);
                const qty = Number(i.quantity || 0);
                const curP = Number(i.price || 0);
                const isUnknown = !isNotBought && Boolean(i.priceUnknown) && curP <= 0;
                const estP = i.estimatedPrice !== undefined && i.estimatedPrice !== null ? Number(i.estimatedPrice) : null;
                const priceDiff = isNotBought
                    ? ` <span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-200 text-[10px] font-bold">NOT BOUGHT</span>`
                    : (isUnknown
                        ? ' <span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 text-[10px] font-bold">Quote TBD</span>'
                        : (estP !== null && Math.abs(estP - curP) > 0.01
                            ? ` <span class="text-amber-700 dark:text-amber-300 font-semibold">(was ${money(estP)} &rarr; ${money(curP)})</span>`
                            : ` (@ ${money(curP)})`));
                const vendorTag = !isNotBought && i.supplier ? ` <span class="text-[10px] text-purple-700 dark:text-purple-300 font-semibold">[${escapeHtml(i.supplier)}]</span>` : '';
                const unitConvNote = !isNotBought && (i.unitChanged || (Number(i.conversionFactor || 1) !== 1 && i.baseUnit))
                    ? ` <span class="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 text-[10px] font-semibold">${escapeHtml(i.originalUnit || i.baseUnit || '')} &rarr; ${escapeHtml(i.unit || '')} (1=${Number(i.conversionFactor || 1)} ${escapeHtml(i.baseUnit || '')})</span>`
                    : '';
                const overTag = !isNotBought && i.overPurchased
                    ? ` <span class="px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 text-[10px] font-bold">OVER (${Number(i.equivalentBaseQuantity || 0)} vs ${Number(i.originalRequestedQuantity || 0)} ${escapeHtml(i.originalUnit || i.baseUnit || '')})</span>`
                    : '';
                return `
                    <div class="approval-item-row p-2 rounded border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-750/60 transition-colors ${isNotBought ? 'opacity-60' : ''}" data-index="${idx}">
                        <label class="flex items-start gap-2 ${isNotBought ? 'cursor-default' : 'cursor-pointer'} text-xs">
                            <input type="checkbox"
                                class="approval-item-toggle mt-0.5 rounded text-green-600 focus:ring-green-500 disabled:opacity-50"
                                data-id="${escapeHtml(req.id)}"
                                data-index="${idx}"
                                data-qty="${qty}"
                                data-price="${isUnknown || isNotBought ? 0 : curP}"
                                data-unknown="${isUnknown ? '1' : '0'}"
                                checked ${isNotBought ? 'disabled' : ''}>
                            <span class="approval-item-label flex-1 text-gray-800 dark:text-gray-200">
                                <strong class="${isNotBought ? 'line-through text-gray-500' : ''}">${escapeHtml(i.name)}</strong> — ${qty} ${escapeHtml(i.unit || '')}${priceDiff}${unitConvNote}${overTag}${vendorTag}
                            </span>
                        </label>
                        <input type="text"
                            class="approval-item-reason hidden mt-1.5 w-full p-1.5 text-[11px] border border-rose-300 dark:border-rose-700 rounded bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-100"
                            data-id="${escapeHtml(req.id)}"
                            data-index="${idx}"
                            placeholder="Optional reason for rejecting/pinning out this item...">
                    </div>
                `;
            }).join('');

            const requestedByEmail = state.allUsersCache.find(u => u.id === req.createdBy)?.email || req.createdByEmail || 'N/A';
            const budgetImpact = computeBudgetImpact({
                req,
                budgets: state.budgetsCache,
                requests: state.allRequestsCache,
                hotelSettings: getHotelSettings()
            });
            const budgetBadgeHtml = budgetImpact.excludedAsStoreRestock
                ? `<div class="mt-2 p-2 rounded bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-[11px] text-blue-800 dark:text-blue-200">
                       <i class="fas fa-warehouse mr-1"></i> Central Store Restock PO — does not charge any department budget (departments are charged when issuing from Store).
                   </div>`
                : (!budgetImpact.hasBudget ? '' : (
                budgetImpact.wouldExceed
                    ? `<div class="mt-2 p-2 rounded bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-700 text-[11px] text-rose-800 dark:text-rose-200 font-semibold">
                           <i class="fas fa-exclamation-triangle mr-1"></i> OVER BUDGET (${escapeHtml(budgetImpact.period)}): Exceeds monthly budget by <strong>${money(budgetImpact.exceededBy)}</strong> (${budgetImpact.usagePctAfter}% used).
                       </div>`
                    : `<div class="mt-2 p-2 rounded bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-[11px] text-emerald-800 dark:text-emerald-200">
                           <i class="fas fa-wallet mr-1"></i> Budget (${escapeHtml(budgetImpact.period)}): <strong>${money(budgetImpact.remainingAfter)}</strong> remaining after approval (${budgetImpact.usagePctAfter}% used).
                       </div>`
            ));
            const taxBadge = Number(req.taxRate || 0) > 0
                ? `<span class="ml-1.5 text-[11px] font-normal text-gray-500 dark:text-gray-400">(${req.taxIncluded ? 'prices incl. ' : 'incl. +'}${Number(req.taxRate)}% ${escapeHtml(req.taxLabel || 'VAT')})</span>`
                : '';
            const deltaDiff = roundQty(effectiveCost - origCost, 2);
            const deltaPct = origCost > 0 ? roundQty((deltaDiff / origCost) * 100, 1) : 100;
            const amendmentBox = isAmendment
                ? `<div class="mt-2 p-2 rounded bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 text-[11px] text-amber-900 dark:text-amber-200 space-y-0.5">
                       <div><strong>Orig. Estimate:</strong> ${money(origCost)} &rarr; <strong>Vendor Quote:</strong> ${money(effectiveCost)} (${deltaDiff >= 0 ? '+' : ''}${deltaPct}%)</div>
                       ${req.hasUnitChange && req.unitChangeSummary ? `<div><strong>Unit Changed:</strong> ${escapeHtml(req.unitChangeSummary)}</div>` : ''}
                       ${req.hasOverPurchase && req.overPurchaseSummary ? `<div class="text-rose-700 dark:text-rose-300 font-bold"><strong>Over-Purchase:</strong> ${escapeHtml(req.overPurchaseSummary)}</div>` : ''}
                       ${req.supplier ? `<div><strong>Vendor(s):</strong> ${escapeHtml(req.supplier)}</div>` : ''}
                       ${req.amendmentReason ? `<div><strong>Quote / Amendment Note:</strong> <em>${escapeHtml(req.amendmentReason)}</em></div>` : ''}
                   </div>`
                : '';

            const decisionHeading = isAmendment
                ? 'GM Quote / Amendment Decision'
                : (isSvc ? 'General Manager Service Order Decision' : (isPO ? 'General Manager PO Decision' : 'Finance / GM Requisition Decision'));
            const willDirectOrder = Boolean(isAmendment && String(req.supplier || '').trim() && String(req.expectedDeliveryDate || '').trim());
            const baseApproveLabel = isAmendment
                ? (willDirectOrder
                    ? (budgetImpact.wouldExceed ? 'Approve & Order (Over Budget)' : 'Approve & Place Order')
                    : (budgetImpact.wouldExceed ? 'Approve Quote (Over Budget)' : 'Approve Quote'))
                : (budgetImpact.wouldExceed ? 'Approve (Over Budget)' : 'Approve');
            const totalDisplayText = (req.hasUnquotedItems && effectiveCost <= 0)
                ? 'Quote TBD (Unknown Prices)'
                : `${money(effectiveCost)}${req.hasUnquotedItems ? ' + Quote TBD' : ''}`;

            return `
                <div class="approval-card border rounded-lg overflow-hidden bg-white dark:bg-gray-800 hover:shadow-md transition-shadow duration-200"
                     data-id="${escapeHtml(req.id)}"
                     data-tax-rate="${Number(req.taxRate || 0)}"
                     data-tax-included="${req.taxIncluded ? 'true' : 'false'}"
                     data-discount="${Number(req.discountAmount || 0)}"
                     data-base-approve="${escapeHtml(baseApproveLabel)}">
                    <div class="bg-gray-50 dark:bg-gray-750 px-4 py-3 flex flex-wrap justify-between items-center gap-2 border-b border-gray-200 dark:border-gray-700">
                        <div class="flex flex-wrap items-center gap-2 min-w-0">
                            <span class="font-bold text-gray-900 dark:text-gray-100">${escapeHtml(req.department)}</span>
                            ${typeBanner}
                            ${mdBadgeHtml}
                            ${rfqBadgeHtml}
                            ${buildCreditBadgeHtml(req, null, { compact: true })}
                        </div>
                        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500 dark:text-gray-400 min-w-0">
                            <span class="break-all">Requested by: <strong class="text-gray-700 dark:text-gray-300">${escapeHtml(requestedByEmail)}</strong></span>
                            <span>•</span>
                            <span>Required: <strong class="text-gray-700 dark:text-gray-300">${escapeHtml(req.requiredBy || 'N/A')}</strong></span>
                            <span>•</span>
                            <span class="px-2 py-0.5 text-xs rounded-full bg-blue-100 text-blue-800 dark:bg-blue-700 dark:text-blue-200 font-semibold">${escapeHtml(req.priority)}</span>
                        </div>
                    </div>
                    <div class="p-4">
                        <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
                            <div class="lg:col-span-5">
                                <div class="flex items-center justify-between mb-1.5">
                                    <h4 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider">Items (Uncheck to Reject)</h4>
                                    <span class="approval-kept-badge text-[11px] font-bold text-emerald-700 dark:text-emerald-300" data-id="${escapeHtml(req.id)}">${(req.items || []).length}/${(req.items || []).length} selected</span>
                                </div>
                                <div class="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">${itemsChecklist}</div>
                                <p class="font-extrabold text-sm text-gray-900 dark:text-gray-100 mt-2">
                                    Total: <span class="approval-card-total" data-id="${escapeHtml(req.id)}">${totalDisplayText}</span>${taxBadge}
                                </p>
                                ${serviceMetaBox}
                                ${amendmentBox}
                                ${budgetBadgeHtml}
                            </div>
                            <div class="lg:col-span-3">
                                <h4 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">Notes &amp; Justification</h4>
                                <p class="text-sm text-gray-700 dark:text-gray-300 italic">${escapeHtml(req.notes || 'No notes provided.')}</p>
                            </div>
                            <div class="lg:col-span-4">
                                <h4 class="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1">${decisionHeading}</h4>
                                <textarea data-id="${escapeHtml(req.id)}" class="approval-notes-input w-full p-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 resize-none mb-2" rows="2" placeholder="Optional approval / rejection instructions..."></textarea>
                                <div class="flex space-x-2">
                                    <button data-id="${escapeHtml(req.id)}" data-over-budget="${budgetImpact.wouldExceed ? 'true' : 'false'}" class="approve-btn flex-1 px-3 py-2 ${budgetImpact.wouldExceed ? 'bg-amber-600 hover:bg-amber-700' : 'bg-green-600 hover:bg-green-700'} text-white rounded-md text-sm font-semibold transition-colors shadow-sm"><i class="fas fa-check mr-1"></i>${baseApproveLabel}</button>
                                    <button data-id="${escapeHtml(req.id)}" class="reject-btn flex-1 px-3 py-2 bg-red-600 hover:bg-red-700 text-white rounded-md text-sm font-semibold transition-colors shadow-sm"><i class="fas fa-times mr-1"></i>Reject</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            `;
            } catch (cardErr) {
                console.error('Failed to render approval card for', req?.id, cardErr);
                return `
                    <div class="approval-card border border-amber-300 dark:border-amber-700 rounded-lg p-4 bg-amber-50/70 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3" data-id="${escapeHtml(req?.id || '')}">
                        <div class="text-xs text-amber-900 dark:text-amber-200">
                            <strong>${escapeHtml(getDisplayRequestRef(req))}</strong> (${escapeHtml(req?.status || 'Pending')}) — ${escapeHtml(req?.department || 'Department')}
                            <span class="block text-[11px] opacity-80">Could not expand full preview card; open View Details to review and act.</span>
                        </div>
                        <button type="button" class="view-request-btn px-3 py-1.5 bg-hotel-accent hover:bg-blue-600 text-white rounded text-xs font-semibold" data-id="${escapeHtml(req?.id || '')}"><i class="fas fa-eye mr-1"></i>View Details</button>
                    </div>
                `;
            }
        }).join('');

        container.querySelectorAll('.approval-item-toggle').forEach(cb => {
            cb.addEventListener('change', () => {
                const reqId = cb.dataset.id;
                const card = cb.closest('.approval-card');
                if (!card) return;
                const row = cb.closest('.approval-item-row');
                const reasonInp = row?.querySelector('.approval-item-reason');
                const labelEl = row?.querySelector('.approval-item-label');
                if (row) {
                    row.classList.toggle('bg-rose-50/70', !cb.checked);
                    row.classList.toggle('dark:bg-rose-950/30', !cb.checked);
                    row.classList.toggle('border-rose-300', !cb.checked);
                }
                if (labelEl) labelEl.classList.toggle('line-through', !cb.checked);
                if (reasonInp) reasonInp.classList.toggle('hidden', cb.checked);

                const toggles = Array.from(card.querySelectorAll('.approval-item-toggle'));
                const kept = toggles.filter(t => t.checked);
                const taxRate = parseFloat(card.dataset.taxRate) || 0;
                const taxIncluded = card.dataset.taxIncluded === 'true';
                const discountAmount = parseFloat(card.dataset.discount) || 0;
                const keptItems = kept.map(t => ({
                    quantity: parseFloat(t.dataset.qty) || 0,
                    price: parseFloat(t.dataset.price) || 0
                }));
                const unquotedKept = kept.filter(t => t.dataset.unknown === '1').length;
                const totals = computeRequestTotals({ items: keptItems, taxRate, discountAmount, taxIncluded });

                const keptBadge = card.querySelector(`.approval-kept-badge[data-id="${reqId}"]`);
                if (keptBadge) keptBadge.textContent = `${kept.length}/${toggles.length} selected`;

                const totalEl = card.querySelector(`.approval-card-total[data-id="${reqId}"]`);
                if (totalEl) {
                    totalEl.textContent = (totals.totalCost <= 0 && unquotedKept > 0)
                        ? `${unquotedKept} Quote TBD`
                        : `${money(totals.totalCost)}${unquotedKept > 0 ? ` + ${unquotedKept} TBD` : ''}`;
                }

                const approveBtn = card.querySelector(`.approve-btn[data-id="${reqId}"]`);
                if (approveBtn) {
                    const baseLabel = card.dataset.baseApprove || 'Approve';
                    approveBtn.disabled = kept.length === 0;
                    approveBtn.classList.toggle('opacity-50', kept.length === 0);
                    approveBtn.classList.toggle('cursor-not-allowed', kept.length === 0);
                    approveBtn.innerHTML = kept.length === toggles.length
                        ? `<i class="fas fa-check mr-1"></i>${escapeHtml(baseLabel)}`
                        : (kept.length > 0
                            ? `<i class="fas fa-check mr-1"></i>Approve (${kept.length}/${toggles.length})`
                            : `<i class="fas fa-ban mr-1"></i>None Selected`);
                }
            });
        });
    }
}

// ============================================================================
// Inventory Rendering
// ============================================================================

export function renderInventory(items, searchTerm = '') {
    const tableBody = document.getElementById('inventory-table');
    const emptyState = document.getElementById('inventory-empty');
    if (!tableBody || !emptyState) return;

    const canReceiveInv = hasPermission(state.userRole, 'receive_po_goods');
    const canIssueInv = hasPermission(state.userRole, 'issue_store_stock');
    const canAuditInv = hasPermission(state.userRole, 'view_audit_logs') || hasPermission(state.userRole, 'manage_inventory');
    const canEditSku = hasPermission(state.userRole, 'manage_inventory');
    const canAdjustInv = hasPermission(state.userRole, 'adjust_inventory_stock');
    const canDeleteSku = hasPermission(state.userRole, 'delete_inventory_items');
    const canEdit = canReceiveInv || canIssueInv || canAuditInv || canEditSku || canAdjustInv || canDeleteSku;
    let itemsToDisplay = [...items];

    if (searchTerm) {
        const lc = searchTerm.toLowerCase();
        itemsToDisplay = itemsToDisplay.filter(item =>
            (item.name || '').toLowerCase().includes(lc) || (item.category || '').toLowerCase().includes(lc)
        );
    }

    itemsToDisplay.sort((a, b) => {
        const rawA = a[state.inventorySortColumn] ?? '';
        const rawB = b[state.inventorySortColumn] ?? '';
        const aVal = typeof rawA === 'string' ? rawA.toLowerCase() : Number(rawA || 0);
        const bVal = typeof rawB === 'string' ? rawB.toLowerCase() : Number(rawB || 0);
        if (aVal < bVal) return state.inventorySortDirection === 'asc' ? -1 : 1;
        if (aVal > bVal) return state.inventorySortDirection === 'asc' ? 1 : -1;
        return 0;
    });

    if (itemsToDisplay.length === 0) {
        tableBody.innerHTML = '';
        emptyState.classList.remove('hidden');
        renderTablePaginationBar('inventory-pagination', {
            page: 1,
            pageSize: state.inventoryUiPageSize,
            totalItems: 0,
            tableKey: 'inventory'
        });
        return;
    } else {
        emptyState.classList.add('hidden');
    }

    const pageSize = state.inventoryUiPageSize || 50;
    const totalPages = Math.max(1, Math.ceil(itemsToDisplay.length / pageSize));
    state.inventoryUiPage = Math.min(Math.max(1, state.inventoryUiPage || 1), totalPages);
    const startIdx = (state.inventoryUiPage - 1) * pageSize;
    const pageItems = itemsToDisplay.slice(startIdx, startIdx + pageSize);

    tableBody.innerHTML = pageItems.map(item => {
        let status, color;
        if (item.stock <= 0) { status = 'Out of Stock'; color = 'red'; }
        else if (item.stock < item.min) { status = 'Low Stock'; color = 'yellow'; }
        else { status = 'In Stock'; color = 'green'; }
        const safeId = escapeHtml(item.id);
        const actionsHtml = canEdit ? `
            <td class="px-3 md:px-4 py-2.5 whitespace-nowrap text-right text-sm">
                <div class="inline-flex items-center space-x-1">
                    ${canReceiveInv ? `<button data-id="${safeId}" class="receive-item-btn p-1.5 text-emerald-600 hover:text-emerald-800 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded transition-colors" title="Receive / Fill Store (Stock In)"><i class="fas fa-arrow-circle-down"></i></button>` : ''}
                    ${canIssueInv ? `<button data-id="${safeId}" class="issue-item-btn p-1.5 text-blue-600 hover:text-blue-800 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 rounded transition-colors" title="Issue / Check Out stock to department" ${item.stock <= 0 ? 'disabled style="opacity: 0.35; cursor: not-allowed;"' : ''}><i class="fas fa-dolly"></i></button>` : ''}
                    ${canAuditInv ? `<button data-id="${safeId}" class="view-item-history-btn p-1.5 text-indigo-600 hover:text-indigo-800 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded transition-colors" aria-label="View history" title="View Audit Trail & Movement History"><i class="fas fa-history"></i></button>` : ''}
                    ${(canEditSku || canAdjustInv) ? `<button data-id="${safeId}" class="edit-item-btn p-1.5 text-hotel-accent hover:text-hotel-secondary hover:bg-amber-50 dark:hover:bg-amber-950/50 rounded transition-colors" aria-label="Edit item" title="${canEditSku ? 'Edit Item Details & Adjust Stock' : 'Adjust Store Stock Count'}"><i class="fas fa-edit"></i></button>` : ''}
                    ${canDeleteSku ? `<button data-id="${safeId}" class="delete-item-btn p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/50 rounded transition-colors" aria-label="Delete item" title="Delete Item"><i class="fas fa-trash"></i></button>` : ''}
                </div>
            </td>` : '';
        const locsSummary = item.stockByLocation && typeof item.stockByLocation === 'object'
            ? Object.entries(item.stockByLocation).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k}: ${Number(v)}`).join(' · ')
            : '';
        const soonBatch = Array.isArray(item.batches)
            ? [...item.batches].filter(b => b?.expiryDate && Number(b.qty || 0) > 0).sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))[0]
            : null;
        return `
            <tr class="hover:bg-gray-50 dark:hover:bg-gray-700/60 transition-colors">
                <td class="px-3 md:px-4 py-2.5 font-medium text-gray-900 dark:text-gray-100 max-w-[220px]" title="${escapeHtml(item.name)}">
                    <div class="truncate">${escapeHtml(item.name)}</div>
                    ${soonBatch ? `<div class="text-[10px] font-semibold ${soonBatch.expiryDate < getLocalDateIsoString() ? 'text-rose-600' : 'text-amber-600'}"><i class="fas fa-hourglass-half mr-0.5"></i>Exp: ${escapeHtml(soonBatch.expiryDate)} (${Number(soonBatch.qty)})</div>` : ''}
                    ${locsSummary && Object.keys(item.stockByLocation || {}).length > 1 ? `<div class="text-[10px] text-cyan-700 dark:text-cyan-300 truncate" title="${escapeHtml(locsSummary)}">${escapeHtml(locsSummary)}</div>` : ''}
                </td>
                <td class="px-3 md:px-4 py-2.5 whitespace-nowrap text-xs text-gray-600 dark:text-gray-300">${escapeHtml(item.category)}</td>
                <td class="px-3 md:px-4 py-2.5 whitespace-nowrap text-xs font-semibold text-gray-800 dark:text-gray-200">
                    <div>${money(item.price || 0)}${item.unit ? ' / ' + escapeHtml(item.unit) : ''}</div>
                    ${item.lastSupplier ? `<div class="text-[10px] text-gray-400 font-normal truncate max-w-[140px]" title="Last Vendor: ${escapeHtml(item.lastSupplier)} (${money(item.lastVendorPrice ?? item.price ?? 0)})">Last: ${escapeHtml(item.lastSupplier)}</div>` : ''}
                </td>
                <td class="px-3 md:px-4 py-2.5 whitespace-nowrap text-xs font-bold ${item.stock <= 0 ? 'text-red-600' : (item.stock < item.min ? 'text-amber-600' : 'text-emerald-600')}">${Number(item.stock || 0)} ${escapeHtml(item.unit || '')}</td>
                <td class="px-3 md:px-4 py-2.5 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">${Number(item.min || 0)} ${escapeHtml(item.unit || '')}</td>
                <td class="px-3 md:px-4 py-2.5 whitespace-nowrap"><span class="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-${color}-100 text-${color}-800 dark:bg-${color}-900/60 dark:text-${color}-200">${status}</span></td>
                ${actionsHtml}
            </tr>
        `;
    }).join('');

    // Update sort icons
    document.querySelectorAll('#inventory-table-element th[data-sort] i').forEach(icon => {
        icon.classList.remove('fa-sort-up', 'fa-sort-down');
        icon.classList.add('fa-sort');
    });
    const currentSortIcon = document.querySelector(`#inventory-table-element th[data-sort="${state.inventorySortColumn}"] i`);
    if (currentSortIcon) {
        currentSortIcon.classList.remove('fa-sort');
        currentSortIcon.classList.add(state.inventorySortDirection === 'asc' ? 'fa-sort-up' : 'fa-sort-down');
    }
    renderStoreOperations();
    updateUIVisibility();
    renderTablePaginationBar('inventory-pagination', {
        page: state.inventoryUiPage,
        pageSize,
        totalItems: itemsToDisplay.length,
        tableKey: 'inventory'
    });
}

// ============================================================================
// Reports Rendering
// ============================================================================

function getPeriodStart(date, periodType) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    if (periodType === 'week') { d.setDate(d.getDate() - d.getDay()); }
    else if (periodType === 'month') { d.setDate(1); }
    else if (periodType === 'year') { d.setMonth(0, 1); }
    return d.getTime();
}

export function renderReports(requestsToRender) {
    const kpiContainer = document.getElementById('report-kpis');
    const apSummaryContainer = document.getElementById('report-ap-summary');
    const reportSummaryDiv = document.getElementById('report-summary');
    const deptContainer = document.getElementById('report-dept-breakdown');
    const vendorContainer = document.getElementById('report-vendor-breakdown');
    const detailedReportTableDiv = document.getElementById('detailed-report-table');
    const reportsEmptyState = document.getElementById('reports-empty');
    if (!reportSummaryDiv || !detailedReportTableDiv || !reportsEmptyState) return;

    const list = Array.isArray(requestsToRender) ? requestsToRender : [];
    const analytics = computeReportAnalytics(list);

    if (kpiContainer) {
        const varPositive = analytics.varianceAmount > 0.01;
        const varNegative = analytics.varianceAmount < -0.01;
        const varColor = varPositive ? 'text-rose-600 dark:text-rose-400' : varNegative ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-700 dark:text-gray-200';
        const varPrefix = analytics.varianceAmount > 0 ? '+' : '';
        kpiContainer.innerHTML = `
            <div class="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40">
                <p class="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Filtered Requests</p>
                <p class="text-2xl font-bold text-hotel-primary dark:text-hotel-accent mt-1">${analytics.totalCount}</p>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">${analytics.purchaseCount} POs &bull; ${analytics.storeCount} Store &bull; ${analytics.totalItemLines} line items</p>
            </div>
            <div class="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40">
                <p class="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Committed Spend</p>
                <p class="text-2xl font-bold text-gray-900 dark:text-gray-100 mt-1">${money(analytics.totalCommittedSpend)}</p>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">PO: ${money(analytics.poCommittedSpend)} &bull; Store: ${money(analytics.storeCommittedSpend)}</p>
            </div>
            <div class="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40">
                <p class="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">PO Variance vs Estimate</p>
                <p class="text-2xl font-bold ${varColor} mt-1">${varPrefix}${money(analytics.varianceAmount)}</p>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">${varPrefix}${analytics.variancePct}% vs Est ${money(analytics.poEstimatedOnCommitted)}</p>
            </div>
            <div class="p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40">
                <p class="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Fulfillment &amp; Vendors</p>
                <p class="text-2xl font-bold text-emerald-700 dark:text-emerald-400 mt-1">${analytics.completionRatePct}%</p>
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">${analytics.completedCount} completed &bull; ${analytics.vendors.length} vendors${analytics.shortageCount ? ` &bull; ${analytics.shortageCount} shortage` : ''}</p>
            </div>
        `;
    }

    if (apSummaryContainer) {
        const ap = computeApPaymentAnalytics(list);
        if (ap.trackedCount === 0) {
            apSummaryContainer.innerHTML = `<div class="px-3.5 py-2.5 rounded-lg border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/60 dark:bg-gray-900/30 text-xs text-gray-500 dark:text-gray-400 flex items-center gap-2">
                <i class="fas fa-wallet text-gray-400" aria-hidden="true"></i>
                <span>No Accounts Payable POs in current filter (AP tracks Ordered, Partially Received, Received &amp; Issued Purchase Orders).</span>
            </div>`;
        } else {
            const overdueCardCls = ap.overdueCount > 0
                ? 'border-rose-300 dark:border-rose-700 bg-rose-50/80 dark:bg-rose-950/30'
                : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/40';
            apSummaryContainer.innerHTML = `
                <div class="rounded-xl border border-teal-200 dark:border-teal-800/70 bg-teal-50/50 dark:bg-teal-950/20 p-3.5">
                    <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                        <h3 class="text-xs font-bold uppercase tracking-wider text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                            <i class="fas fa-wallet text-teal-600 dark:text-teal-400" aria-hidden="true"></i>
                            Accounts Payable (Supplier Payments)
                        </h3>
                        <span class="text-[11px] font-semibold text-teal-800 dark:text-teal-300">${ap.paidCount} Paid &bull; ${ap.partialCount} Partial &bull; ${ap.unpaidCount} Unpaid${ap.unpaidCreditCount > 0 ? ` &bull; <span class="text-amber-700 dark:text-amber-300 font-bold">${ap.unpaidCreditCount} Open Credit (${money(ap.unpaidCreditBalance)})</span>` : ''}${ap.overdueCount > 0 ? ` &bull; <span class="text-rose-600 dark:text-rose-400 font-bold">${ap.overdueCount} Overdue</span>` : ''}</span>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs">
                        <div class="p-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/40">
                            <p class="text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">AP Tracked POs</p>
                            <p class="text-lg font-bold text-gray-900 dark:text-gray-100 mt-0.5">${ap.trackedCount}</p>
                        </div>
                        <div class="p-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/40">
                            <p class="text-[10px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Net Payable</p>
                            <p class="text-lg font-bold text-gray-900 dark:text-gray-100 mt-0.5">${money(ap.totalNetPayable)}</p>
                        </div>
                        <div class="p-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/40">
                            <p class="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">Total Paid</p>
                            <p class="text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">${money(ap.totalPaid)}</p>
                        </div>
                        <div class="p-2.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900/40">
                            <p class="text-[10px] font-semibold uppercase tracking-wide ${ap.totalBalanceDue > 0.009 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'}">Balance Due</p>
                            <p class="text-lg font-bold ${ap.totalBalanceDue > 0.009 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-700 dark:text-emerald-400'} mt-0.5">${money(ap.totalBalanceDue)}</p>
                        </div>
                        <div class="p-2.5 rounded-lg border ${overdueCardCls} col-span-2 sm:col-span-1">
                            <p class="text-[10px] font-semibold uppercase tracking-wide ${ap.overdueCount > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-gray-500 dark:text-gray-400'}">Overdue (${ap.overdueCount})</p>
                            <p class="text-lg font-bold ${ap.overdueCount > 0 ? 'text-rose-700 dark:text-rose-300' : 'text-gray-700 dark:text-gray-300'} mt-0.5">${money(ap.overdueAmount)}</p>
                        </div>
                    </div>
                </div>
            `;
        }
    }

    reportSummaryDiv.innerHTML = analytics.periods.length === 0
        ? '<p class="text-xs text-gray-500 py-2">No period activity for active filters.</p>'
        : `<table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 mb-2 text-xs sm:text-sm">
            <thead class="bg-gray-50 dark:bg-gray-800"><tr>
                <th class="px-4 py-2.5 text-left text-xs font-semibold text-gray-500 uppercase tracking-wider dark:text-gray-400">Period</th>
                <th class="px-4 py-2.5 text-center text-xs font-semibold text-gray-500 uppercase tracking-wider dark:text-gray-400">Requests</th>
                <th class="px-4 py-2.5 text-center text-xs font-semibold text-gray-500 uppercase tracking-wider dark:text-gray-400">PO / Store</th>
                <th class="px-4 py-2.5 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider dark:text-gray-400">Estimated (PO)</th>
                <th class="px-4 py-2.5 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider dark:text-gray-400">Committed PO</th>
                <th class="px-4 py-2.5 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider dark:text-gray-400">Store Issues</th>
                <th class="px-4 py-2.5 text-right text-xs font-semibold text-gray-500 uppercase tracking-wider dark:text-gray-400">Variance</th>
            </tr></thead>
            <tbody class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
                ${analytics.periods.map(p => {
                    const pVarCls = p.variance > 0.01 ? 'text-rose-600 dark:text-rose-400' : p.variance < -0.01 ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-500';
                    const pVarPrefix = p.variance > 0 ? '+' : '';
                    return `<tr>
                        <td class="px-4 py-2.5 font-semibold text-gray-900 dark:text-gray-100">${escapeHtml(p.label)}</td>
                        <td class="px-4 py-2.5 text-center">${p.count} <span class="text-[11px] text-gray-400">(${p.completedCount} done)</span></td>
                        <td class="px-4 py-2.5 text-center">${p.poCount} / ${p.storeCount}</td>
                        <td class="px-4 py-2.5 text-right text-gray-600 dark:text-gray-300">${money(p.estimated)}</td>
                        <td class="px-4 py-2.5 text-right font-semibold">${money(p.poCommitted)}</td>
                        <td class="px-4 py-2.5 text-right text-gray-600 dark:text-gray-300">${money(p.storeCommitted)}</td>
                        <td class="px-4 py-2.5 text-right font-semibold ${pVarCls}">${pVarPrefix}${money(p.variance)}</td>
                    </tr>`;
                }).join('')}
            </tbody>
            <tfoot class="bg-gray-100 dark:bg-gray-700 font-bold text-gray-900 dark:text-gray-100"><tr>
                <td class="px-4 py-2.5">Total (${analytics.periods.length} ${analytics.periods.length === 1 ? 'period' : 'periods'})</td>
                <td class="px-4 py-2.5 text-center">${analytics.totalCount} (${analytics.completedCount} done)</td>
                <td class="px-4 py-2.5 text-center">${analytics.purchaseCount} / ${analytics.storeCount}</td>
                <td class="px-4 py-2.5 text-right">${money(analytics.poEstimatedOnCommitted)}</td>
                <td class="px-4 py-2.5 text-right">${money(analytics.poCommittedSpend)}</td>
                <td class="px-4 py-2.5 text-right">${money(analytics.storeCommittedSpend)}</td>
                <td class="px-4 py-2.5 text-right">${analytics.varianceAmount > 0 ? '+' : ''}${money(analytics.varianceAmount)}</td>
            </tr></tfoot>
        </table>`;

    if (deptContainer) {
        deptContainer.innerHTML = analytics.departments.length === 0
            ? '<p class="text-xs text-gray-500">No department data for active filters.</p>'
            : `<table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                <thead class="bg-white/80 dark:bg-gray-800"><tr>
                    <th class="px-3 py-2 text-left font-semibold text-gray-500 uppercase">Department</th>
                    <th class="px-3 py-2 text-center font-semibold text-gray-500 uppercase">Reqs</th>
                    <th class="px-3 py-2 text-right font-semibold text-gray-500 uppercase">PO Spend</th>
                    <th class="px-3 py-2 text-right font-semibold text-gray-500 uppercase">Store</th>
                    <th class="px-3 py-2 text-right font-semibold text-gray-500 uppercase">Total</th>
                    <th class="px-3 py-2 text-right font-semibold text-gray-500 uppercase">Share</th>
                </tr></thead>
                <tbody class="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-800">
                    ${analytics.departments.map(d => `<tr>
                        <td class="px-3 py-2 font-semibold text-gray-800 dark:text-gray-100">${escapeHtml(d.department)}</td>
                        <td class="px-3 py-2 text-center">${d.count}</td>
                        <td class="px-3 py-2 text-right">${money(d.poSpend)}</td>
                        <td class="px-3 py-2 text-right">${money(d.storeSpend)}</td>
                        <td class="px-3 py-2 text-right font-semibold text-hotel-primary dark:text-hotel-accent">${money(d.committedTotal)}</td>
                        <td class="px-3 py-2 text-right text-gray-500">${d.sharePct}%</td>
                    </tr>`).join('')}
                </tbody>
            </table>`;
    }

    if (vendorContainer) {
        vendorContainer.innerHTML = analytics.vendors.length === 0
            ? '<p class="text-xs text-gray-500">No committed vendor spend for active filters.</p>'
            : `<table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                <thead class="bg-white/80 dark:bg-gray-800"><tr>
                    <th class="px-3 py-2 text-left font-semibold text-gray-500 uppercase">Vendor / Supplier</th>
                    <th class="px-3 py-2 text-center font-semibold text-gray-500 uppercase">POs</th>
                    <th class="px-3 py-2 text-center font-semibold text-gray-500 uppercase">Score</th>
                    <th class="px-3 py-2 text-center font-semibold text-gray-500 uppercase">On-Time / Lead</th>
                    <th class="px-3 py-2 text-right font-semibold text-gray-500 uppercase">Committed</th>
                    <th class="px-3 py-2 text-right font-semibold text-gray-500 uppercase">Share</th>
                </tr></thead>
                <tbody class="divide-y divide-gray-200 dark:divide-gray-700 bg-white dark:bg-gray-800">
                    ${analytics.vendors.map(v => {
                        const sc = computeVendorScorecard(list, v.vendor);
                        const scCls = sc.score === null ? 'text-gray-400' : (sc.score >= 85 ? 'text-emerald-700 dark:text-emerald-300' : (sc.score >= 65 ? 'text-amber-700 dark:text-amber-300' : 'text-rose-600 dark:text-rose-400'));
                        return `<tr>
                        <td class="px-3 py-2 font-semibold text-gray-800 dark:text-gray-100">${escapeHtml(v.vendor)}</td>
                        <td class="px-3 py-2 text-center">${v.poCount}</td>
                        <td class="px-3 py-2 text-center font-bold ${scCls}">${sc.score !== null ? `${sc.score}/100` : '—'}</td>
                        <td class="px-3 py-2 text-center text-[11px] text-gray-500">${sc.onTimePct !== null ? `${sc.onTimePct}%` : '—'} / ${sc.avgLeadDays !== null ? `${sc.avgLeadDays}d` : '—'}</td>
                        <td class="px-3 py-2 text-right font-semibold text-emerald-700 dark:text-emerald-400">${money(v.committedSpend)}</td>
                        <td class="px-3 py-2 text-right text-gray-500">${v.sharePct}%</td>
                    </tr>`;
                    }).join('')}
                </tbody>
            </table>`;
    }

    let detailedHtml = `<table class="min-w-[880px] w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs sm:text-sm">
        <thead class="bg-gray-50 dark:bg-gray-800"><tr>
            <th class="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Date &amp; Ref #</th>
            <th class="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Flow &amp; Dept</th>
            <th class="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Vendor(s)</th>
            <th class="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Line Items &amp; Qty</th>
            <th class="px-3 py-2.5 text-right text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Financials</th>
            <th class="px-3 py-2.5 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Status &amp; Audit</th>
            <th class="px-3 py-2.5 text-right text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Actions</th>
        </tr></thead><tbody class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">`;
    const sorted = [...list].sort((a, b) => (b.createdAt?.toDate ? b.createdAt.toDate().getTime() : 0) - (a.createdAt?.toDate ? a.createdAt.toDate().getTime() : 0));

    if (sorted.length === 0) {
        detailedHtml += `<tr><td colspan="7" class="text-center p-4 text-gray-500">No requests found with current filters.</td></tr>`;
        reportsEmptyState.classList.remove('hidden');
        detailedHtml += '</tbody></table>';
        detailedReportTableDiv.innerHTML = detailedHtml;
        renderTablePaginationBar('reports-pagination', {
            page: 1,
            pageSize: state.reportsUiPageSize,
            totalItems: 0,
            tableKey: 'reports',
            hasMoreCloud: false
        });
    } else {
        reportsEmptyState.classList.add('hidden');
        const pageSize = state.reportsUiPageSize || 50;
        const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
        state.reportsUiPage = Math.min(Math.max(1, state.reportsUiPage || 1), totalPages);
        const startIdx = (state.reportsUiPage - 1) * pageSize;
        const pageRows = sorted.slice(startIdx, startIdx + pageSize);

        pageRows.forEach(req => {
            const isSvc = isServiceRequest(req);
            const isPO = isPurchaseRequest(req);
            const isExt = isPO || isSvc;
            const date = req.createdAt?.toDate ? req.createdAt.toDate().toLocaleDateString() : 'N/A';
            const refId = (req.id || '').slice(0, 8);
            const requestedByEmail = state.allUsersCache.find(u => u.id === req.createdBy)?.email || req.createdByEmail || 'N/A';
            const flowBadge = isSvc
                ? '<span class="inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200">WO</span>'
                : (isPO
                    ? '<span class="inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200">PO</span>'
                    : '<span class="inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200">Store</span>');
            const vendorsList = isExt ? extractRequestVendors(req) : ['Central Store'];
            const vendorHtml = vendorsList.length > 0
                ? vendorsList.map(v => `<span class="inline-block px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-[11px] font-medium mr-1 mb-0.5">${escapeHtml(v)}</span>`).join('')
                : '<span class="text-gray-400 text-xs">Unassigned</span>';
            const items = Array.isArray(req.items) ? req.items : [];
            const itemsHtml = items.slice(0, 3).map(it => {
                const origQ = Number(it.originalRequestedQuantity || 0);
                const qtyStr = origQ > 0 && origQ !== Number(it.quantity)
                    ? `${it.quantity}/${origQ}`
                    : `${it.quantity ?? 0}`;
                const unitStr = formatUnitLabel(it.unit || 'Each');
                const rejTag = it.rejectedByApprover ? ' <span class="text-rose-500 font-semibold">[Rej]</span>' : (it.notPurchased ? ' <span class="text-rose-500 font-semibold">[Not Bought]</span>' : '');
                return `<div class="truncate max-w-[230px] text-xs">${escapeHtml(it.name || 'Item')} &times; ${qtyStr} ${escapeHtml(unitStr)}${rejTag}</div>`;
            }).join('');
            const moreItemsHtml = items.length > 3 ? `<div class="text-[11px] text-gray-400">+${items.length - 3} more item(s)</div>` : '';
            const effectiveCost = getEffectiveRequestCost(req);
            const estCost = req.estimatedTotalCost !== undefined && req.estimatedTotalCost !== null ? Number(req.estimatedTotalCost) : null;
            const varDelta = estCost !== null ? roundQty(effectiveCost - estCost, 2) : 0;
            const varHtml = estCost !== null && Math.abs(varDelta) >= 0.01
                ? `<div class="text-[11px] ${varDelta > 0 ? 'text-rose-600' : 'text-emerald-600'}">Est ${money(estCost)} (${varDelta > 0 ? '+' : ''}${money(varDelta)})</div>`
                : (req.hasUnknownPrices ? '<div class="text-[11px] text-amber-600">Unquoted Estimate</div>' : '');
            const taxHtml = (Number(req.taxAmount || 0) > 0 || Number(req.discountAmount || 0) > 0)
                ? `<div class="text-[10px] text-gray-400">${Number(req.taxAmount || 0) > 0 ? `Tax +${money(req.taxAmount)}` : ''}${Number(req.discountAmount || 0) > 0 ? ` Disc -${money(req.discountAmount)}` : ''}</div>`
                : '';
            const apSummary = isApTrackablePO(req) ? computePaymentSummary(req) : null;
            const apFinancialNote = apSummary
                ? `<div class="text-[10px] mt-0.5 ${apSummary.balanceDue > 0.009 ? (apSummary.isOverdue ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-amber-700 dark:text-amber-300 font-semibold') : 'text-emerald-700 dark:text-emerald-400 font-semibold'}">${apSummary.balanceDue > 0.009 ? `Bal: ${money(apSummary.balanceDue)}` : 'Settled'}${apSummary.paidAmount > 0.009 && apSummary.balanceDue > 0.009 ? ` (Paid ${money(apSummary.paidAmount)})` : ''}</div>${apSummary.creditNoteTotal > 0.009 ? `<div class="text-[10px] text-rose-500">RTV -${money(apSummary.creditNoteTotal)}</div>` : ''}`
                : '';
            const creditBadgeHtml = buildCreditBadgeHtml(req, apSummary, { compact: true });
            const apBadgeHtml = (apSummary || creditBadgeHtml) ? `<div class="mt-1 flex flex-wrap gap-1 justify-end">${creditBadgeHtml}${apSummary ? buildApBadgeHtml(apSummary, { compact: true }) : ''}</div>` : '';
            const auditTrailParts = [];
            if (req.processedByEmail) auditTrailParts.push(`Apr: ${req.processedByEmail}`);
            if (req.orderedByEmail) auditTrailParts.push(`Ord: ${req.orderedByEmail}`);
            if (req.shortagePending) auditTrailParts.push('Shortage: Awaiting Dept Consent');
            else if (req.shortageConsentDecision) auditTrailParts.push(`Shortage: ${req.shortageConsentDecision}`);
            const showVoucher = ['Approved', 'Qty Consent Pending', 'Amendment Pending', 'Ordered', 'Partially Received', 'Received', 'Partially Issued', 'Issued', 'Completed'].includes(req.status);
            const showGrn = isPO && ((Array.isArray(req.grnHistory) && req.grnHistory.length > 0) || ['Partially Received', 'Received', 'Issued'].includes(req.status));
            const safeId = escapeHtml(req.id || '');

            detailedHtml += `
                <tr class="hover:bg-gray-50 dark:hover:bg-gray-700/60 transition-colors">
                    <td class="px-3 py-2.5 align-top whitespace-nowrap">
                        <div class="font-medium">${escapeHtml(date)}</div>
                        <div class="font-mono text-[11px] text-gray-500">${escapeHtml(getDisplayRequestRef(req))}${req.archived === true ? ' <span class="text-slate-500">[ARC]</span>' : ''}</div>
                        ${req.invoiceNumber || req.deliveryNote ? `<div class="text-[10px] text-indigo-600 dark:text-indigo-400">Inv: ${escapeHtml(req.invoiceNumber || req.deliveryNote)}</div>` : ''}
                    </td>
                    <td class="px-3 py-2.5 align-top">
                        <div class="flex items-center gap-1.5 mb-0.5">${flowBadge} <span class="font-semibold">${escapeHtml(req.department || 'N/A')}</span></div>
                        <div class="text-[11px] text-gray-500 dark:text-gray-300 truncate max-w-[165px]">${escapeHtml(requestedByEmail)}</div>
                    </td>
                    <td class="px-3 py-2.5 align-top max-w-[165px]">${vendorHtml}</td>
                    <td class="px-3 py-2.5 align-top">${itemsHtml || '<span class="text-xs text-gray-400">—</span>'}${moreItemsHtml}</td>
                    <td class="px-3 py-2.5 align-top text-right whitespace-nowrap">
                        <div class="font-bold">${money(effectiveCost)}</div>
                        ${varHtml}
                        ${taxHtml}
                        ${apFinancialNote}
                    </td>
                    <td class="px-3 py-2.5 align-top">
                        ${getStatusBadge(req.status)}
                        ${apBadgeHtml}
                        ${auditTrailParts.length ? `<div class="text-[10px] text-gray-500 dark:text-gray-400 mt-1 max-w-[180px] truncate" title="${escapeHtml(auditTrailParts.join(' | '))}">${escapeHtml(auditTrailParts.join(' | '))}</div>` : ''}
                    </td>
                    <td class="px-3 py-2.5 align-top text-right whitespace-nowrap">
                        <div class="inline-flex flex-wrap justify-end gap-1">
                            <button type="button" class="view-request-btn px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-xs font-medium text-gray-700 dark:text-gray-200" data-id="${safeId}" title="View full request & audit trail"><i class="fas fa-eye"></i></button>
                            ${showVoucher ? `<button type="button" class="download-voucher-pdf-btn px-2 py-1 rounded bg-blue-50 hover:bg-blue-100 dark:bg-blue-900/40 text-xs font-medium text-blue-700 dark:text-blue-200" data-id="${safeId}" title="Download PO / Slip PDF"><i class="fas fa-file-pdf"></i></button>` : ''}
                            ${showGrn ? `<button type="button" class="download-grn-pdf-btn px-2 py-1 rounded bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-900/40 text-xs font-medium text-emerald-700 dark:text-emerald-200" data-id="${safeId}" title="Download GRN PDF"><i class="fas fa-clipboard-check"></i></button>` : ''}
                        </div>
                    </td>
                </tr>
            `;
        });
        detailedHtml += '</tbody></table>';
        detailedReportTableDiv.innerHTML = detailedHtml;
        renderTablePaginationBar('reports-pagination', {
            page: state.reportsUiPage,
            pageSize,
            totalItems: sorted.length,
            tableKey: 'reports',
            hasMoreCloud: false
        });
    }
}

export function getFilteredReportRequests() {
    if (!state.reportsRangeLoaded) return [];
    const fromDate = document.getElementById('from-date-filter')?.value || '';
    const toDate = document.getElementById('to-date-filter')?.value || '';
    const status = document.getElementById('status-filter')?.value || '';
    const paymentFilter = document.getElementById('report-payment-filter')?.value || '';
    const userIdFilter = document.getElementById('user-filter')?.value || '';
    const flowFilter = document.getElementById('report-flow-filter')?.value || '';
    const deptFilter = document.getElementById('report-department-filter')?.value || '';
    const vendorFilter = document.getElementById('report-vendor-filter')?.value || '';
    const searchQuery = (document.getElementById('report-search-filter')?.value || '').trim().toLowerCase();

    const showArchived = document.getElementById('report-show-archived')?.checked === true;
    let filtered = [...(state.reportsRangeCache || [])];
    if (!showArchived) {
        filtered = filtered.filter(req => req.archived !== true);
    }
    if (fromDate && toDate) {
        filtered = filterRequestsByDateRange(filtered, fromDate, toDate);
    } else if (fromDate) {
        filtered = filterRequestsByDateRange(filtered, fromDate, fromDate);
    }
    if (status) {
        filtered = filtered.filter(req => req.status === status);
    }
    if (paymentFilter) {
        filtered = filtered.filter(req => matchesPaymentStatusFilter(req, paymentFilter));
    }
    if (userIdFilter) {
        filtered = filtered.filter(req => req.createdBy === userIdFilter);
    }
    if (flowFilter === 'purchase') {
        filtered = filtered.filter(req => isPurchaseRequest(req));
    } else if (flowFilter === 'service') {
        filtered = filtered.filter(req => isServiceRequest(req));
    } else if (flowFilter === 'store') {
        filtered = filtered.filter(req => !isExternalOrder(req));
    }
    if (deptFilter) {
        filtered = filtered.filter(req => (req.department || '').trim() === deptFilter);
    }
    if (vendorFilter) {
        filtered = filtered.filter(req => {
            if (!isExternalOrder(req)) return false;
            const vendors = extractRequestVendors(req);
            return vendors.some(v => (typeof v === 'string' ? v : v?.name) === vendorFilter);
        });
    }
    if (searchQuery) {
        filtered = filtered.filter(req => {
            const itemsText = Array.isArray(req.items)
                ? req.items.map(it => `${it.name || ''} ${it.vendor || ''}`).join(' ')
                : '';
            const vendorsText = extractRequestVendors(req).map(v => v.name).join(' ');
            const haystack = [
                req.id,
                req.id?.slice(0, 8),
                req.requestNumber,
                req.department,
                req.createdByEmail,
                req.orderedByEmail,
                req.approvedByEmail,
                req.invoiceNumber,
                req.deliveryNote,
                req.supplier,
                req.justification,
                req.shortageReason,
                vendorsText,
                itemsText
            ].filter(Boolean).join(' ').toLowerCase();
            return haystack.includes(searchQuery);
        });
    }
    return filtered;
}

export function applyReportFilters() {
    const promptEl = document.getElementById('reports-date-prompt');
    const printableEl = document.getElementById('report-printable-content');
    const statusEl = document.getElementById('reports-range-status');
    if (!state.reportsRangeLoaded) {
        if (promptEl) promptEl.classList.remove('hidden');
        if (printableEl) printableEl.classList.add('hidden');
        if (statusEl) statusEl.textContent = 'Select From & To dates and click Load / Apply Filters';
        state.currentFilteredRequests = [];
        return;
    }
    if (promptEl) promptEl.classList.add('hidden');
    if (printableEl) printableEl.classList.remove('hidden');
    state.currentFilteredRequests = getFilteredReportRequests();
    if (statusEl) {
        const capNote = state.reportsRangeCapped ? ` (capped at ${SPARK_QUERY_LIMITS.REPORTS_RANGE} — narrow dates for complete set)` : '';
        statusEl.textContent = `${state.currentFilteredRequests.length} matching record(s) from ${state.reportsRangeFrom} → ${state.reportsRangeTo}${capNote}`;
    }
    renderReports(state.currentFilteredRequests);
}

export function populateReportFilters(users = [], sourceRequests = null) {
    const reqSource = Array.isArray(sourceRequests)
        ? sourceRequests
        : (state.reportsRangeLoaded ? (state.reportsRangeCache || []) : (state.allRequestsCache || []));
    const userFilter = document.getElementById('user-filter');
    if (userFilter) {
        const currentVal = userFilter.value;
        const userMap = new Map();
        (users || []).forEach(u => {
            if (u?.id) userMap.set(u.id, u.displayName ? `${u.displayName} (${u.email || u.id})` : (u.email || u.id));
        });
        reqSource.forEach(req => {
            if (req?.createdBy && !userMap.has(req.createdBy)) {
                userMap.set(req.createdBy, req.createdByEmail || req.createdBy);
            }
        });
        userFilter.innerHTML = '<option value="">All Users</option>';
        Array.from(userMap.entries())
            .sort((a, b) => a[1].localeCompare(b[1]))
            .forEach(([uid, label]) => {
                const option = document.createElement('option');
                option.value = uid;
                option.textContent = label;
                userFilter.appendChild(option);
            });
        userFilter.value = currentVal;
    }

    const deptFilter = document.getElementById('report-department-filter');
    if (deptFilter) {
        const currentDept = deptFilter.value;
        const deptSet = new Set(getActiveDepartments());
        reqSource.forEach(req => {
            if (req?.department) deptSet.add(req.department.trim());
        });
        deptFilter.innerHTML = '<option value="">All Departments</option>';
        Array.from(deptSet).filter(Boolean).sort().forEach(dept => {
            const opt = document.createElement('option');
            opt.value = dept;
            opt.textContent = dept;
            deptFilter.appendChild(opt);
        });
        deptFilter.value = currentDept;
    }

    const vendorFilter = document.getElementById('report-vendor-filter');
    if (vendorFilter) {
        const currentVendor = vendorFilter.value;
        const vendorSet = new Set((state.vendorsCache || []).map(v => (v?.name || '').trim()).filter(Boolean));
        reqSource.forEach(req => {
            extractRequestVendors(req).forEach(v => vendorSet.add(typeof v === 'string' ? v : v?.name));
        });
        vendorFilter.innerHTML = '<option value="">All Vendors</option>';
        Array.from(vendorSet).filter(Boolean).sort().forEach(vendor => {
            const opt = document.createElement('option');
            opt.value = vendor;
            opt.textContent = vendor;
            vendorFilter.appendChild(opt);
        });
        vendorFilter.value = currentVendor;
    }
}

// ============================================================================
// Budgets Rendering
// ============================================================================

export function renderBudgets(budgets, requests) {
    const overviewContainer = document.getElementById('budgets-overview');
    const emptyState = document.getElementById('budgets-empty');
    const budgetChartCanvas = document.getElementById('budgetChart');
    if (!overviewContainer || !emptyState || !budgetChartCanvas) return;

    const currentYear = new Date().getFullYear().toString();
    const currentYearBudgets = budgets.filter(b => b.year === currentYear);

    if (currentYearBudgets.length === 0) {
        overviewContainer.innerHTML = '';
        emptyState.classList.remove('hidden');
        if (state.budgetChart) state.budgetChart.destroy();
        return;
    }

    emptyState.classList.add('hidden');

    const hotelCfg = getHotelSettings();
    const now = new Date();
    const currentPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const liveSpendMap = computeMonthlyBudgetSpendMap(requests || [], hotelCfg);

    const budgetData = currentYearBudgets.map(budget => {
        const key = `${budget.month}::${budget.department}`;
        const isCurrentMonth = budget.month === currentPeriod;
        const liveSpent = liveSpendMap.get(key) || 0;
        const hasPersisted = budget.spentSyncedAt !== undefined && budget.spentSyncedAt !== null || typeof budget.spentAmount === 'number';
        const persistedSpent = Number(budget.spentAmount || 0);
        let spent = liveSpent;
        let spendSource = 'live';
        if (!isCurrentMonth) {
            if (hasPersisted && liveSpent === 0) {
                spent = persistedSpent;
                spendSource = 'synced';
            } else if (hasPersisted && persistedSpent > liveSpent) {
                spent = persistedSpent;
                spendSource = 'synced';
            } else if (liveSpent > 0) {
                spent = liveSpent;
                spendSource = 'partial';
            } else {
                spent = 0;
                spendSource = 'unsynced';
            }
        }
        const baseAmount = Number(budget.amount || 0);
        const carryoverAmount = hotelCfg.budgetCarryoverEnabled === true ? Number(budget.carryoverAmount || 0) : 0;
        const amount = roundQty(baseAmount + carryoverAmount, 2);
        const remaining = roundQty(amount - spent, 2);
        const percentage = amount > 0 ? (spent / amount) * 100 : 0;
        return { ...budget, baseAmount, carryoverAmount, amount, spent, remaining, percentage, spendSource };
    });

    budgetData.sort((a, b) => a.month.localeCompare(b.month) || a.department.localeCompare(b.department));

    let tableHtml = `<table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
        <thead class="bg-gray-50 dark:bg-gray-800"><tr>
            <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Month</th>
            <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Department</th>
            <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Allocated</th>
            <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Committed / Spent</th>
            <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Remaining</th>
            <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider dark:text-gray-400">Usage</th>
        </tr></thead><tbody class="bg-white divide-y divide-gray-200 dark:bg-gray-800">`;

    budgetData.forEach(b => {
        const remainingColor = b.remaining < 0 ? 'text-red-500' : 'text-green-600';
        const progressColor = b.percentage > 90 ? 'bg-red-500' : (b.percentage > 70 ? 'bg-yellow-500' : 'bg-green-500');
        const sourceTag = b.spendSource === 'live'
            ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 text-[10px] font-semibold">Live</span>'
            : (b.spendSource === 'synced'
                ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 text-[10px] font-semibold">Saved</span>'
                : (b.spendSource === 'unsynced'
                    ? '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 text-[10px] font-semibold" title="Past month not synced yet — click Sync Year Spend">Not Synced</span>'
                    : '<span class="ml-1.5 px-1.5 py-0.5 rounded bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200 text-[10px] font-semibold">Partial</span>'));
        tableHtml += `
            <tr class="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                <td class="px-6 py-4 whitespace-nowrap">${escapeHtml(b.month)}</td>
                <td class="px-6 py-4 whitespace-nowrap">${escapeHtml(b.department)}</td>
                <td class="px-6 py-4 whitespace-nowrap">${money(b.amount)}${b.carryoverAmount > 0 ? `<div class="text-[10px] text-teal-700 dark:text-teal-300 font-semibold">+${money(b.carryoverAmount)} carryover</div>` : ''}</td>
                <td class="px-6 py-4 whitespace-nowrap">${money(b.spent)}${sourceTag}</td>
                <td class="px-6 py-4 whitespace-nowrap ${remainingColor}">${money(b.remaining)}</td>
                <td class="px-6 py-4 whitespace-nowrap">
                    <div class="w-full bg-gray-200 rounded-full h-2.5 dark:bg-gray-700">
                        <div class="${progressColor} h-2.5 rounded-full" style="width: ${Math.min(b.percentage, 100)}%"></div>
                    </div>
                </td>
            </tr>
        `;
    });

    tableHtml += `</tbody></table>`;
    overviewContainer.innerHTML = tableHtml;

    // Budget Chart
    const budgetChartCtx = budgetChartCanvas.getContext('2d');
    if (state.budgetChart) state.budgetChart.destroy();

    const departments = [...new Set(budgetData.map(b => b.department))].sort();
    const allocatedData = departments.map(dept =>
        budgetData.filter(b => b.department === dept).reduce((sum, b) => sum + b.amount, 0)
    );
    const spentData = departments.map(dept =>
        budgetData.filter(b => b.department === dept).reduce((sum, b) => sum + b.spent, 0)
    );
    const isDark = document.documentElement.classList.contains('dark');

    state.budgetChart = new Chart(budgetChartCtx, {
        type: 'bar',
        data: {
            labels: departments,
            datasets: [
                {
                    label: 'Allocated Budget',
                    data: allocatedData,
                    backgroundColor: 'rgba(66, 153, 225, 0.6)',
                    borderColor: 'rgba(66, 153, 225, 1)',
                    borderWidth: 1,
                    borderRadius: 5,
                },
                {
                    label: 'Spent',
                    data: spentData,
                    backgroundColor: 'rgba(58, 80, 107, 0.6)',
                    borderColor: 'rgba(58, 80, 107, 1)',
                    borderWidth: 1,
                    borderRadius: 5,
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { callback: function(value) { return getHotelSettings().currency + ' ' + value; }, color: isDark ? '#e2e8f0' : '#4a5568' },
                    grid: { color: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)' }
                },
                x: {
                    ticks: { color: isDark ? '#e2e8f0' : '#4a5568' },
                    grid: { display: false }
                }
            },
            plugins: {
                legend: { position: 'top', labels: { color: isDark ? '#e2e8f0' : '#4a5568' } }
            }
        }
    });
}

// ============================================================================
// User Management — Modals and Table Rendering
// ============================================================================

function getRoleBadge(role) {
    switch (normalizeRole(role)) {
        case 'System Administrator':
            return '<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-200 inline-flex items-center"><i class="fas fa-shield-alt mr-1"></i>Admin</span>';
        case 'General Manager':
            return '<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200 inline-flex items-center"><i class="fas fa-user-tie mr-1"></i>GM</span>';
        case 'Finance Manager':
            return '<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-teal-100 text-teal-800 dark:bg-teal-900/60 dark:text-teal-200 inline-flex items-center"><i class="fas fa-coins mr-1"></i>Finance Mgr</span>';
        case 'Storekeeper':
            return '<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200 inline-flex items-center"><i class="fas fa-warehouse mr-1"></i>Storekeeper</span>';
        case 'Purchasing':
            return '<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 inline-flex items-center"><i class="fas fa-shopping-cart mr-1"></i>Purchasing</span>';
        case 'User':
            return '<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300 inline-flex items-center"><i class="fas fa-user mr-1"></i>User</span>';
        default: {
            const label = buildShortRoleLabel(role);
            return `<span class="px-2.5 py-1 text-xs font-semibold rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-200 inline-flex items-center" title="${escapeHtml(role)}"><i class="fas fa-user-tag mr-1"></i>${escapeHtml(label)}</span>`;
        }
    }
}

export function showUserModal(user) {
    const modal = document.getElementById('user-modal');
    if (!modal) return;

    const normalizedUserRole = normalizeRole(user.role);
    const activeRoles = getActiveRoles();
    const isAdminUser = normalizeRole(state.userRole) === 'System Administrator';
    const selectableRoles = isAdminUser ? activeRoles : activeRoles.filter(r => !isProtectedSystemRole(r) || r === normalizedUserRole);
    const roleList = selectableRoles.includes(normalizedUserRole) ? selectableRoles : [normalizedUserRole, ...selectableRoles];
    const roleOptions = roleList.map(r => `<option value="${escapeHtml(r)}" ${r === normalizedUserRole ? 'selected' : ''}>${escapeHtml(r)}</option>`).join('');
    const deptOptions = getActiveDepartments().map(d => `<option value="${escapeHtml(d)}" ${d === user.department ? 'selected' : ''}>${escapeHtml(d)}</option>`).join('');
    const userStatus = user.status || 'Active';

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md transition-colors duration-300 overflow-hidden mx-4">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <h3 class="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                    <i class="fas fa-user-edit mr-2 text-hotel-accent"></i> Edit User
                </h3>
                <button id="close-user-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <form id="edit-user-form" class="p-6 space-y-4">
                <input type="hidden" id="edit-user-id" value="${escapeHtml(user.id)}">
                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-1">Email</label>
                    <input type="text" value="${escapeHtml(user.email)}" disabled class="w-full p-2.5 text-sm bg-gray-100 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-md text-gray-600 dark:text-gray-300 cursor-not-allowed">
                </div>
                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Role</label>
                    <select id="edit-user-role" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-hotel-accent focus:border-hotel-accent transition-colors">
                        ${roleOptions}
                    </select>
                </div>
                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Department</label>
                    <select id="edit-user-department" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-hotel-accent focus:border-hotel-accent transition-colors">
                        ${deptOptions}
                    </select>
                </div>
                <div>
                    <label class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Account Status</label>
                    <select id="edit-user-status" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-md bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-hotel-accent focus:border-hotel-accent transition-colors">
                        <option value="Active" ${userStatus === 'Active' ? 'selected' : ''}>Active</option>
                        <option value="Suspended" ${userStatus === 'Suspended' ? 'selected' : ''}>Suspended</option>
                        <option value="Deleted" ${userStatus === 'Deleted' ? 'selected' : ''}>Revoked / Deleted</option>
                    </select>
                </div>
                <div class="flex justify-end space-x-3 pt-4 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-user-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">Cancel</button>
                    <button type="submit" class="px-5 py-2 bg-hotel-primary text-white text-sm font-medium rounded-md hover:bg-hotel-secondary transition-colors shadow">Save Changes</button>
                </div>
            </form>
        </div>
    `;

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-user-modal-btn').addEventListener('click', hideUserModal);
    document.getElementById('cancel-user-modal-btn').addEventListener('click', hideUserModal);
}

export function hideUserModal() {
    const modal = document.getElementById('user-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function renderUsersTable(users, searchTerm = '') {
    const tableBody = document.getElementById('users-table');
    const emptyState = document.getElementById('users-empty');
    if (!tableBody || !emptyState) return;

    let displayUsers = users || state.allUsersCache || [];
    const showDeleted = !!document.getElementById('show-deleted-users-toggle')?.checked;
    if (!showDeleted) {
        displayUsers = displayUsers.filter(u => u.status !== 'Deleted');
    }

    if (searchTerm) {
        const lc = searchTerm.toLowerCase();
        displayUsers = displayUsers.filter(u =>
            (u.email && u.email.toLowerCase().includes(lc)) ||
            (u.role && u.role.toLowerCase().includes(lc)) ||
            (u.department && u.department.toLowerCase().includes(lc)) ||
            (u.status && u.status.toLowerCase().includes(lc))
        );
    }

    if (displayUsers.length === 0) {
        tableBody.innerHTML = '';
        emptyState.classList.remove('hidden');
    } else {
        emptyState.classList.add('hidden');
        tableBody.innerHTML = displayUsers.map(user => {
            const isSelf = user.id === state.userId;
            const status = user.status || 'Active';
            const statusDot = status === 'Active'
                ? '<span class="inline-block w-2.5 h-2.5 rounded-full bg-emerald-500 mr-2" title="Active"></span>'
                : (status === 'Deleted'
                    ? '<span class="inline-block w-2.5 h-2.5 rounded-full bg-gray-400 mr-2" title="Revoked / Deleted"></span>'
                    : '<span class="inline-block w-2.5 h-2.5 rounded-full bg-red-500 mr-2" title="Suspended"></span>');
            const statusPill = status === 'Deleted'
                ? '<span class="ml-2 px-1.5 py-0.5 text-[10px] bg-red-100 dark:bg-red-900/50 text-red-700 dark:text-red-300 rounded font-semibold">Revoked</span>'
                : (status === 'Suspended'
                    ? '<span class="ml-2 px-1.5 py-0.5 text-[10px] bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 rounded font-semibold">Suspended</span>'
                    : '');

            const createdDate = user.createdAt?.toDate ? user.createdAt.toDate().toLocaleDateString() : 'N/A';
            const safeId = escapeHtml(user.id);
            const safeEmail = escapeHtml(user.email);

            return `
                <tr class="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors ${status === 'Deleted' ? 'opacity-60' : ''}">
                    <td class="px-6 py-4 whitespace-nowrap text-sm font-medium text-gray-900 dark:text-gray-100 flex items-center">
                        ${statusDot}
                        <span>${safeEmail}</span>
                        ${isSelf ? '<span class="ml-2 px-1.5 py-0.5 text-xs bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 rounded font-normal">You</span>' : ''}
                        ${statusPill}
                    </td>
                    <td class="px-6 py-4 whitespace-nowrap text-sm">${getRoleBadge(user.role)}</td>
                    <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-300">
                        <i class="fas fa-building text-gray-400 mr-1.5 text-xs"></i>${escapeHtml(user.department || 'N/A')}
                    </td>
                    <td class="px-6 py-4 whitespace-nowrap text-sm text-gray-500 dark:text-gray-400">
                        ${escapeHtml(createdDate)}
                    </td>
                    <td class="px-6 py-4 whitespace-nowrap text-sm text-right font-medium">
                        <div class="flex items-center justify-end space-x-1">
                            <button class="edit-user-btn p-1.5 text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 hover:bg-blue-50 dark:hover:bg-gray-700 rounded transition-colors" data-id="${safeId}" title="Edit User Role, Department & Status">
                                <i class="fas fa-edit"></i>
                            </button>
                            <button class="reset-pwd-user-btn p-1.5 text-amber-600 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 hover:bg-amber-50 dark:hover:bg-gray-700 rounded transition-colors" data-id="${safeId}" data-email="${safeEmail}" title="Send Password Reset Email">
                                <i class="fas fa-key"></i>
                            </button>
                            ${!isSelf && status !== 'Deleted' ? `
                            <button class="delete-user-btn p-1.5 text-red-600 hover:text-red-800 dark:text-red-400 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-gray-700 rounded transition-colors" data-id="${safeId}" data-email="${safeEmail}" title="Revoke / Delete User Access">
                                <i class="fas fa-trash"></i>
                            </button>
                            ` : ''}
                        </div>
                    </td>
                </tr>
            `;
        }).join('');
    }
}

// ============================================================================
// Stock Reconciliation Report
// ============================================================================

/**
 * Computes reconciliation data for all inventory items against stock movements.
 * Compares item.stock with sum of movements (IN minus OUT) and flags mismatches.
 * @returns {Array<Object>} List of reconciled item objects
 */
export function computeStockReconciliation() {
    const items = state.inventoryItemsCache || [];
    const movements = state.stockMovementsCache || [];

    // Group movements by itemId or normalized itemName
    const movementsByItem = new Map();

    movements.forEach(m => {
        const qty = Number(m.quantity) || 0;
        const type = String(m.type || '').toUpperCase();
        const key = m.itemId || (m.itemName ? m.itemName.trim().toLowerCase() : null);
        if (!key) return;

        if (!movementsByItem.has(key)) {
            movementsByItem.set(key, { totalIn: 0, totalOut: 0, count: 0 });
        }
        const record = movementsByItem.get(key);
        record.count += 1;
        if (type === 'IN') {
            record.totalIn += qty;
        } else if (type === 'OUT') {
            record.totalOut += qty;
        }
    });

    return items.map(item => {
        const keyById = item.id;
        const keyByName = item.name ? item.name.trim().toLowerCase() : '';

        const recordById = movementsByItem.get(keyById) || { totalIn: 0, totalOut: 0, count: 0 };
        const recordByName = (keyByName && keyByName !== keyById) ? (movementsByItem.get(keyByName) || { totalIn: 0, totalOut: 0, count: 0 }) : { totalIn: 0, totalOut: 0, count: 0 };

        const totalIn = roundQty(recordById.totalIn + recordByName.totalIn);
        const totalOut = roundQty(recordById.totalOut + recordByName.totalOut);
        const movementCount = recordById.count + recordByName.count;

        const systemStock = roundQty(item.stock || 0);
        const computedStock = roundQty(totalIn - totalOut);
        const difference = roundQty(systemStock - computedStock);
        const isMatch = Math.abs(difference) < 0.001;

        return {
            id: item.id,
            name: item.name,
            category: item.category || 'General',
            price: Number(item.price || 0),
            systemStock,
            totalIn,
            totalOut,
            computedStock,
            difference,
            isMatch,
            movementCount
        };
    }).sort((a, b) => {
        if (a.isMatch !== b.isMatch) return a.isMatch ? 1 : -1;
        return a.name.localeCompare(b.name);
    });
}

let activeReconciliationFilter = 'all';
let activeReconciliationSearch = '';

export function showStockReconciliationModal() {
    const modal = document.getElementById('stock-reconciliation-modal');
    if (!modal) return;

    activeReconciliationFilter = 'all';
    activeReconciliationSearch = '';
    state.reconUiPage = 1;

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-5xl transition-colors duration-300 overflow-hidden mx-4 max-h-[92vh] flex flex-col">
            <!-- Modal Header -->
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <div class="flex items-center space-x-3">
                    <div class="w-10 h-10 rounded-lg bg-indigo-100 dark:bg-indigo-900/50 flex items-center justify-center text-indigo-600 dark:text-indigo-300">
                        <i class="fas fa-balance-scale text-lg"></i>
                    </div>
                    <div>
                        <h3 class="text-lg font-bold text-gray-900 dark:text-gray-100">Stock Reconciliation Report</h3>
                        <p class="text-xs text-gray-500 dark:text-gray-400">Compares current inventory stock against the sum of stock movements (IN minus OUT).</p>
                    </div>
                </div>
                <button id="close-stock-reconciliation-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors p-1" aria-label="Close reconciliation modal">
                    <i class="fas fa-times text-lg"></i>
                </button>
            </div>

            <!-- Modal Body -->
            <div class="p-5 overflow-y-auto flex-1 space-y-4">
                <!-- Educational Explainer Card -->
                <div class="bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/60 rounded-lg p-3 text-xs text-indigo-950 dark:text-indigo-200 flex items-start space-x-2.5">
                    <i class="fas fa-info-circle text-indigo-600 dark:text-indigo-400 text-sm mt-0.5 flex-shrink-0"></i>
                    <div class="flex-1 space-y-1">
                        <div class="font-bold text-gray-900 dark:text-gray-100">How Stock Reconciliation Works:</div>
                        <p class="leading-relaxed">
                            <strong>System Stock</strong> is what is currently saved on each inventory card. 
                            <strong>Computed Stock</strong> is calculated from the movement audit ledger (<code class="font-mono bg-indigo-100 dark:bg-indigo-900/60 px-1 py-0.5 rounded text-[11px]">Total IN - Total OUT</code>).
                        </p>
                        <p class="text-indigo-800 dark:text-indigo-300">
                            Items that had stock before movement tracking began show a variance (System Stock vs Computed Stock). Click <strong>Auto-Reconcile Variances</strong> (or click <strong>Reconcile</strong> / <strong>Set Baseline</strong> on any row) to record the missing opening balance or adjustment in the movement ledger.
                        </p>
                    </div>
                </div>

                <!-- Movement Date Range Query Bar (Spark Plan quota guard) -->
                <div class="p-3 rounded-lg bg-gray-50 dark:bg-gray-750/70 border border-gray-200 dark:border-gray-700 flex flex-wrap items-end justify-between gap-2 text-xs">
                    <div class="flex flex-wrap items-end gap-2">
                        <div>
                            <label for="recon-from-date" class="block text-[11px] font-semibold text-gray-600 dark:text-gray-300 mb-1">From Date *</label>
                            <input type="date" id="recon-from-date" value="${escapeHtml(state.stockMovementsRangeFrom || '')}" class="p-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                        </div>
                        <div>
                            <label for="recon-to-date" class="block text-[11px] font-semibold text-gray-600 dark:text-gray-300 mb-1">To Date *</label>
                            <input type="date" id="recon-to-date" value="${escapeHtml(state.stockMovementsRangeTo || '')}" class="p-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                        </div>
                        <button type="button" id="load-recon-range-btn" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-semibold transition-colors">Load Movements</button>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5">
                        <button type="button" class="date-range-preset-btn px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-indigo-500 text-gray-700 dark:text-gray-200 font-medium" data-target="recon" data-preset="7d">Last 7 Days</button>
                        <button type="button" class="date-range-preset-btn px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-indigo-500 text-gray-700 dark:text-gray-200 font-medium" data-target="recon" data-preset="month">This Month</button>
                        <button type="button" class="date-range-preset-btn px-2.5 py-1 rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 hover:border-indigo-500 text-gray-700 dark:text-gray-200 font-medium" data-target="recon" data-preset="prev_month">Last Month</button>
                    </div>
                </div>
                <div id="recon-ledger-warning"></div>

                <!-- Summary Metrics Cards -->
                <div id="reconciliation-kpis" class="grid grid-cols-2 md:grid-cols-4 gap-3"></div>

                <!-- Controls: Filter Tabs & Search & Export -->
                <div class="flex flex-col sm:flex-row justify-between items-center gap-3 pt-1">
                    <div class="flex flex-wrap items-center gap-1.5 bg-gray-100 dark:bg-gray-700 p-1 rounded-lg text-xs w-full sm:w-auto">
                        <button type="button" class="recon-filter-btn px-3 py-1.5 rounded-md font-semibold transition-colors bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm" data-filter="all">All Items (<span id="recon-count-all">0</span>)</button>
                        <button type="button" class="recon-filter-btn px-3 py-1.5 rounded-md font-semibold transition-colors text-gray-600 dark:text-gray-300 hover:text-gray-900" data-filter="mismatch">Mismatches (<span id="recon-count-mismatch">0</span>)</button>
                        <button type="button" class="recon-filter-btn px-3 py-1.5 rounded-md font-semibold transition-colors text-gray-600 dark:text-gray-300 hover:text-gray-900" data-filter="match">Matched (<span id="recon-count-match">0</span>)</button>
                    </div>
                    <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        <div class="relative flex-1 sm:w-56">
                            <input type="text" id="recon-search-input" placeholder="Filter by item or category..." class="w-full pl-8 pr-3 py-1.5 text-xs border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 focus:ring-indigo-500 focus:border-indigo-500">
                            <i class="fas fa-search absolute left-2.5 top-2 text-gray-400 text-xs"></i>
                        </div>
                        <button type="button" id="recon-auto-baseline-btn" class="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-semibold flex items-center transition-colors shadow-sm whitespace-nowrap" title="Automatically record opening balances or reconciling adjustments for all mismatched items">
                            <i class="fas fa-magic mr-1.5"></i> Auto-Reconcile Variances
                        </button>
                        <button type="button" id="recon-export-csv-btn" class="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center transition-colors shadow-sm whitespace-nowrap" title="Export Reconciliation Report to CSV">
                            <i class="fas fa-file-csv mr-1.5"></i> Export CSV
                        </button>
                    </div>
                </div>

                <!-- Reconciliation Results Table Container -->
                <div id="reconciliation-table-container" class="border border-gray-200 dark:border-gray-700 rounded-lg overflow-x-auto"></div>
                <div id="recon-pagination" class="mt-2"></div>
            </div>

            <!-- Modal Footer -->
            <div class="p-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-750 flex justify-between items-center text-xs text-gray-500 dark:text-gray-400">
                <div>
                    <span>Computed Stock formula: <code class="font-mono bg-gray-200 dark:bg-gray-700 px-1 py-0.5 rounded text-[11px]">Total IN - Total OUT</code></span>
                </div>
                <button type="button" id="close-stock-reconciliation-btn-bottom" class="px-5 py-2 bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold rounded-md transition-colors shadow">Close</button>
            </div>
        </div>
    `;

    renderReconciliationContent();

    modal.classList.remove('hidden', 'opacity-0', 'invisible');

    document.getElementById('close-stock-reconciliation-btn').addEventListener('click', hideStockReconciliationModal);
    document.getElementById('close-stock-reconciliation-btn-bottom').addEventListener('click', hideStockReconciliationModal);

    const filterBtns = modal.querySelectorAll('.recon-filter-btn');
    filterBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            filterBtns.forEach(b => {
                b.classList.remove('bg-white', 'dark:bg-gray-600', 'text-gray-900', 'dark:text-white', 'shadow-sm');
                b.classList.add('text-gray-600', 'dark:text-gray-300');
            });
            btn.classList.add('bg-white', 'dark:bg-gray-600', 'text-gray-900', 'dark:text-white', 'shadow-sm');
            btn.classList.remove('text-gray-600', 'dark:text-gray-300');
            activeReconciliationFilter = btn.dataset.filter;
            state.reconUiPage = 1;
            renderReconciliationContent();
        });
    });

    const searchInput = document.getElementById('recon-search-input');
    if (searchInput) {
        searchInput.addEventListener('input', (e) => {
            activeReconciliationSearch = e.target.value.trim().toLowerCase();
            state.reconUiPage = 1;
            renderReconciliationContent();
        });
    }

    const exportBtn = document.getElementById('recon-export-csv-btn');
    if (exportBtn) {
        exportBtn.addEventListener('click', downloadStockReconciliationCsv);
    }
}

export function hideStockReconciliationModal() {
    const modal = document.getElementById('stock-reconciliation-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function renderReconciliationContent() {
    const ledgerWarn = document.getElementById('recon-ledger-warning');
    if (ledgerWarn) {
        if (!state.stockMovementsRangeLoaded) {
            ledgerWarn.innerHTML = `
                <div class="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-lg p-3 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                    <i class="fas fa-calendar-alt text-amber-600 dark:text-amber-400"></i>
                    <span>Select a <strong>From Date</strong> and <strong>To Date</strong> (or quick preset) above and click <strong>Load Movements</strong> to inspect movement totals without draining Firestore Spark reads.</span>
                </div>
            `;
        } else if (state.stockMovementsRangeCapped) {
            ledgerWarn.innerHTML = `
                <div class="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-lg p-3 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
                    <i class="fas fa-exclamation-circle text-amber-600 dark:text-amber-400"></i>
                    <span>Loaded maximum ${SPARK_QUERY_LIMITS.MOVEMENTS_RANGE} movement records (${escapeHtml(state.stockMovementsRangeFrom)} → ${escapeHtml(state.stockMovementsRangeTo)}). Narrow dates for complete per-day accuracy.</span>
                </div>
            `;
        } else {
            ledgerWarn.innerHTML = `
                <div class="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-lg p-2.5 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                    <i class="fas fa-check-circle text-emerald-600 dark:text-emerald-400"></i>
                    <span>Comparing System Stock against <strong>${(state.stockMovementsCache || []).length}</strong> movement record(s) from <strong>${escapeHtml(state.stockMovementsRangeFrom)}</strong> to <strong>${escapeHtml(state.stockMovementsRangeTo)}</strong>.</span>
                </div>
            `;
        }
    }

    const allResults = computeStockReconciliation();
    const mismatchesCount = allResults.filter(r => !r.isMatch).length;
    const matchesCount = allResults.filter(r => r.isMatch).length;
    const totalCount = allResults.length;

    // Update filter badge counters
    const countAllSpan = document.getElementById('recon-count-all');
    const countMismatchSpan = document.getElementById('recon-count-mismatch');
    const countMatchSpan = document.getElementById('recon-count-match');
    if (countAllSpan) countAllSpan.textContent = totalCount;
    if (countMismatchSpan) {
        countMismatchSpan.textContent = mismatchesCount;
        if (mismatchesCount > 0) {
            countMismatchSpan.className = "px-1.5 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-900/60 dark:text-red-300 font-bold";
        }
    }
    if (countMatchSpan) countMatchSpan.textContent = matchesCount;

    // Render KPIs
    const kpisContainer = document.getElementById('reconciliation-kpis');
    if (kpisContainer) {
        const netDiscrepancyUnits = allResults.reduce((sum, r) => sum + Math.abs(r.difference), 0);
        kpisContainer.innerHTML = `
            <div class="bg-gray-50 dark:bg-gray-750 p-3 rounded-lg border border-gray-200 dark:border-gray-700">
                <div class="text-[11px] font-semibold text-gray-500 dark:text-gray-400 uppercase">Inventory SKUs</div>
                <div class="text-xl font-extrabold text-gray-900 dark:text-gray-100 mt-1">${totalCount}</div>
            </div>
            <div class="bg-green-50/70 dark:bg-green-950/20 p-3 rounded-lg border border-green-200 dark:border-green-900/40">
                <div class="text-[11px] font-semibold text-green-700 dark:text-green-400 uppercase">Balanced (Match)</div>
                <div class="text-xl font-extrabold text-green-700 dark:text-green-300 mt-1">${matchesCount}</div>
            </div>
            <div class="${mismatchesCount > 0 ? 'bg-red-50/80 dark:bg-red-950/30 border-red-200 dark:border-red-900/40' : 'bg-gray-50 dark:bg-gray-750 border-gray-200 dark:border-gray-700'} p-3 rounded-lg border">
                <div class="text-[11px] font-semibold ${mismatchesCount > 0 ? 'text-red-700 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'} uppercase">Mismatches</div>
                <div class="text-xl font-extrabold ${mismatchesCount > 0 ? 'text-red-600 dark:text-red-300' : 'text-gray-900 dark:text-gray-100'} mt-1">${mismatchesCount}</div>
            </div>
            <div class="bg-indigo-50/70 dark:bg-indigo-950/20 p-3 rounded-lg border border-indigo-200 dark:border-indigo-900/40">
                <div class="text-[11px] font-semibold text-indigo-700 dark:text-indigo-400 uppercase">Total Unit Variance</div>
                <div class="text-xl font-extrabold text-indigo-700 dark:text-indigo-300 mt-1">${netDiscrepancyUnits}</div>
            </div>
        `;
    }

    // Filter by tab
    let displayList = allResults;
    if (activeReconciliationFilter === 'mismatch') {
        displayList = displayList.filter(r => !r.isMatch);
    } else if (activeReconciliationFilter === 'match') {
        displayList = displayList.filter(r => r.isMatch);
    }

    // Filter by search
    if (activeReconciliationSearch) {
        displayList = displayList.filter(r =>
            r.name.toLowerCase().includes(activeReconciliationSearch) ||
            r.category.toLowerCase().includes(activeReconciliationSearch)
        );
    }

    const tableContainer = document.getElementById('reconciliation-table-container');
    if (!tableContainer) return;

    if (displayList.length === 0) {
        tableContainer.innerHTML = `
            <div class="text-center py-12 text-gray-500 dark:text-gray-400">
                <i class="fas fa-check-circle text-4xl mb-3 text-green-500"></i>
                <p class="text-sm font-semibold">${activeReconciliationFilter === 'mismatch' ? 'No stock mismatches found! All items match their movement ledger.' : 'No inventory items found matching current filters.'}</p>
            </div>
        `;
        renderTablePaginationBar('recon-pagination', {
            page: 1,
            pageSize: state.reconUiPageSize,
            totalItems: 0,
            tableKey: 'recon'
        });
        return;
    }

    const reconPageSize = state.reconUiPageSize || 50;
    const reconTotalPages = Math.max(1, Math.ceil(displayList.length / reconPageSize));
    state.reconUiPage = Math.min(Math.max(1, state.reconUiPage || 1), reconTotalPages);
    const reconStart = (state.reconUiPage - 1) * reconPageSize;
    const pagedList = displayList.slice(reconStart, reconStart + reconPageSize);

    const rowsHtml = pagedList.map(r => {
        const diffDisplay = r.difference > 0 ? `+${r.difference}` : `${r.difference}`;
        const diffColor = r.isMatch
            ? 'text-gray-500 dark:text-gray-400 font-medium'
            : (r.difference > 0 ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-red-600 dark:text-red-400 font-bold');

        let badgeHtml;
        if (r.isMatch) {
            badgeHtml = `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-green-100 text-green-800 dark:bg-green-900/60 dark:text-green-200 border border-green-200 dark:border-green-800"><i class="fas fa-check mr-1 text-[10px]"></i> Balanced</span>`;
        } else if (r.movementCount === 0 && r.systemStock > 0) {
            badgeHtml = `
                <div class="inline-flex items-center gap-1.5">
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-200 dark:border-amber-800" title="Item has physical stock but no opening movement records">
                        <i class="fas fa-history mr-1 text-[10px]"></i> Needs Baseline
                    </span>
                    <button data-id="${escapeHtml(r.id)}" class="set-single-baseline-btn px-2 py-0.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-[10px] font-bold transition-colors shadow-sm" title="Create opening balance movement of +${r.systemStock}">
                        Set Baseline
                    </button>
                </div>
            `;
        } else {
            const actionTitle = r.difference > 0
                ? `Record missing IN / opening adjustment (+${r.difference})`
                : `Record OUT reconciliation adjustment (${r.difference})`;
            badgeHtml = `
                <div class="inline-flex items-center gap-1.5">
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-900/60 dark:text-red-200 border border-red-200 dark:border-red-800">
                        <i class="fas fa-exclamation-triangle mr-1 text-[10px]"></i> Mismatch (${diffDisplay})
                    </span>
                    <button data-id="${escapeHtml(r.id)}" class="set-single-baseline-btn px-2 py-0.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-[10px] font-bold transition-colors shadow-sm" title="${escapeHtml(actionTitle)}">
                        Reconcile
                    </button>
                </div>
            `;
        }

        const rowBg = !r.isMatch ? 'bg-red-50/40 dark:bg-red-950/10' : '';

        return `
            <tr class="border-b border-gray-150 dark:border-gray-700/60 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors ${rowBg} text-xs">
                <td class="px-4 py-3 font-semibold text-gray-900 dark:text-gray-100">
                    <div>${escapeHtml(r.name)}</div>
                    <span class="text-[10px] text-gray-500 dark:text-gray-400 font-normal">Category: ${escapeHtml(r.category)}</span>
                </td>
                <td class="px-4 py-3 text-center font-bold text-gray-800 dark:text-gray-200 bg-gray-50/50 dark:bg-gray-800/50">
                    ${r.systemStock}
                </td>
                <td class="px-4 py-3 text-center text-emerald-600 dark:text-emerald-400 font-semibold">
                    +${r.totalIn}
                </td>
                <td class="px-4 py-3 text-center text-rose-600 dark:text-rose-400 font-semibold">
                    -${r.totalOut}
                </td>
                <td class="px-4 py-3 text-center font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50/30 dark:bg-indigo-950/20">
                    ${r.computedStock}
                </td>
                <td class="px-4 py-3 text-center ${diffColor}">
                    ${diffDisplay}
                </td>
                <td class="px-4 py-3 text-center whitespace-nowrap">
                    ${badgeHtml}
                </td>
            </tr>
        `;
    }).join('');

    tableContainer.innerHTML = `
        <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
            <thead class="bg-gray-50 dark:bg-gray-750 text-gray-600 dark:text-gray-300">
                <tr>
                    <th class="px-4 py-2.5 text-left font-semibold uppercase tracking-wider">Item & Category</th>
                    <th class="px-4 py-2.5 text-center font-semibold uppercase tracking-wider bg-gray-100/60 dark:bg-gray-700/40" title="Recorded stock value on inventory document">System Stock</th>
                    <th class="px-4 py-2.5 text-center font-semibold uppercase tracking-wider" title="Total received from POs / Vendor Delivery">Total IN</th>
                    <th class="px-4 py-2.5 text-center font-semibold uppercase tracking-wider" title="Total issued to hotel departments">Total OUT</th>
                    <th class="px-4 py-2.5 text-center font-semibold uppercase tracking-wider bg-indigo-50/60 dark:bg-indigo-950/30" title="Expected stock = Total IN minus Total OUT">Computed Stock</th>
                    <th class="px-4 py-2.5 text-center font-semibold uppercase tracking-wider" title="Variance = System Stock minus Computed Stock">Variance</th>
                    <th class="px-4 py-2.5 text-center font-semibold uppercase tracking-wider">Audit Status</th>
                </tr>
            </thead>
            <tbody class="divide-y divide-gray-150 dark:divide-gray-700/60 bg-white dark:bg-gray-800">
                ${rowsHtml}
            </tbody>
        </table>
    `;
    renderTablePaginationBar('recon-pagination', {
        page: state.reconUiPage,
        pageSize: reconPageSize,
        totalItems: displayList.length,
        tableKey: 'recon'
    });
}

export function downloadStockReconciliationCsv() {
    try {
        const results = computeStockReconciliation();
        if (results.length === 0) {
            showNotification("No inventory items found to export.", true);
            return;
        }

        const headers = ['Item Name', 'Category', 'System Stock', 'Total IN (Received)', 'Total OUT (Issued)', 'Computed Stock (IN-OUT)', 'Variance', 'Status'];

        const rows = results.map(r => [
            r.name,
            r.category,
            r.systemStock,
            r.totalIn,
            r.totalOut,
            r.computedStock,
            r.difference > 0 ? `+${r.difference}` : r.difference,
            r.isMatch ? 'Balanced' : 'Mismatch'
        ].map(safeCsvCell).join(','));

        const csvContent = [headers.join(','), ...rows].join('\n');
        const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
        saveBlobFile(blob, `Stock_Reconciliation_Report_${new Date().toISOString().split('T')[0]}.csv`, 'text/csv;charset=utf-8;');
        showNotification("Stock reconciliation report downloaded successfully!");
    } catch (err) {
        console.error('Reconciliation export failed:', err);
        showNotification("Failed to export reconciliation report.", true);
    }
}

// ============================================================================
// Notification Rendering
// ============================================================================

export function toggleNotificationDropdown(forceOpen = null) {
    const dropdown = document.getElementById('notification-dropdown');
    if (!dropdown) return;
    const isHidden = dropdown.classList.contains('hidden');
    const shouldOpen = forceOpen !== null ? forceOpen : isHidden;

    if (shouldOpen) {
        dropdown.classList.remove('hidden');
        setTimeout(() => {
            dropdown.classList.remove('opacity-0', 'scale-95');
            dropdown.classList.add('opacity-100', 'scale-100');
        }, 10);
    } else {
        dropdown.classList.remove('opacity-100', 'scale-100');
        dropdown.classList.add('opacity-0', 'scale-95');
        setTimeout(() => {
            dropdown.classList.add('hidden');
        }, 200);
    }
}

export function renderNotificationBell() {
    const badge = document.getElementById('notification-badge');
    const list = document.getElementById('notifications-list');
    if (!list) return;

    const myNotifications = (state.notificationsCache || []).filter(n =>
        isNotificationVisibleToUser(n, {
            userId: state.userId,
            userRole: state.userRole,
            userDepartment: state.userDepartment
        })
    );

    const unreadCount = myNotifications.filter(n => !Array.isArray(n.readBy) || !n.readBy.includes(state.userId)).length;

    if (badge) {
        if (unreadCount > 0) {
            badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
            badge.classList.remove('hidden');
        } else {
            badge.classList.add('hidden');
        }
    }

    if (myNotifications.length === 0) {
        list.innerHTML = `<div class="p-6 text-center text-xs text-gray-400">No new notifications.</div>`;
        return;
    }

    list.innerHTML = myNotifications.slice(0, 30).map(n => {
        const isRead = Array.isArray(n.readBy) && n.readBy.includes(state.userId);
        let iconHtml = '<i class="fas fa-bell text-amber-500"></i>';
        if (n.type === 'new_request') iconHtml = '<i class="fas fa-file-invoice text-blue-500"></i>';
        else if (n.type === 'amendment') iconHtml = '<i class="fas fa-file-invoice-dollar text-amber-600"></i>';
        else if (n.type === 'approved') iconHtml = '<i class="fas fa-check-circle text-emerald-500"></i>';
        else if (n.type === 'rejected') iconHtml = '<i class="fas fa-times-circle text-rose-500"></i>';
        else if (n.type === 'ordered') iconHtml = '<i class="fas fa-truck text-indigo-500"></i>';
        else if (n.type === 'issued') iconHtml = '<i class="fas fa-dolly text-purple-500"></i>';
        else if (n.type === 'received') iconHtml = '<i class="fas fa-boxes text-emerald-600"></i>';

        const timeStr = n.createdAt?.toDate ? n.createdAt.toDate().toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Just now';

        return `
            <div class="notification-item p-3 hover:bg-gray-50 dark:hover:bg-gray-700/50 cursor-pointer transition-colors flex items-start space-x-3 ${isRead ? 'opacity-70' : 'bg-blue-50/40 dark:bg-blue-950/20 font-medium'}" data-id="${escapeHtml(n.id)}" data-request-id="${escapeHtml(n.requestId || '')}">
                <div class="text-base mt-0.5 flex-shrink-0">${iconHtml}</div>
                <div class="flex-1 min-w-0">
                    <div class="flex justify-between items-baseline mb-0.5">
                        <span class="text-xs font-semibold text-gray-800 dark:text-gray-200 truncate">${escapeHtml(n.title || 'Notification')}</span>
                        <span class="text-[10px] text-gray-400 ml-2 whitespace-nowrap">${escapeHtml(timeStr)}</span>
                    </div>
                    <p class="text-xs text-gray-600 dark:text-gray-300 line-clamp-2 leading-relaxed">${escapeHtml(n.message || '')}</p>
                </div>
                ${!isRead ? '<span class="w-2 h-2 rounded-full bg-blue-500 flex-shrink-0 mt-1.5" title="Unread"></span>' : ''}
            </div>
        `;
    }).join('');
}

export function updateSidebarBadges() {
    syncSidebarGroupHeadings();
    const approvalsBadge = document.getElementById('sidebar-approvals-badge');
    const storeBadge = document.getElementById('sidebar-store-badge');
    const mobileApprovalsBadge = document.getElementById('mobile-approvals-badge');
    const mobileStoreBadge = document.getElementById('mobile-store-badge');
    const requests = state.allRequestsCache || [];

    if (approvalsBadge || mobileApprovalsBadge) {
        const pendingApprovals = (hasAnyApprovalPermission(state.userRole) || hasPermission(state.userRole, 'override_qty_consent'))
            ? requests.filter(r => isRequestInApprovalsQueue(state.userRole, r)).length
            : 0;
        [approvalsBadge, mobileApprovalsBadge].forEach(badge => {
            if (!badge) return;
            if (pendingApprovals > 0) {
                badge.textContent = pendingApprovals;
                badge.classList.remove('hidden');
            } else {
                badge.classList.add('hidden');
            }
        });
    }

    if (storeBadge || mobileStoreBadge) {
        const canIssueStore = hasPermission(state.userRole, 'issue_store_stock');
        const canReceiveStore = hasPermission(state.userRole, 'receive_po_goods');
        const pendingStore = (canIssueStore || canReceiveStore)
            ? requests.filter(r =>
                (canIssueStore && (((r.status === 'Approved' || r.status === 'Partially Issued') && !isExternalOrder(r)) || isPendingDepartmentHandoverPO(r))) ||
                (canReceiveStore && isPurchaseRequest(r) && (r.status === 'Ordered' || r.status === 'Partially Received'))
            ).length
            : 0;
        [storeBadge, mobileStoreBadge].forEach(badge => {
            if (!badge) return;
            if (pendingStore > 0) {
                badge.textContent = pendingStore;
                badge.classList.remove('hidden');
            } else {
                badge.classList.add('hidden');
            }
        });
    }
}

/**
 * Renders the Storekeeper Action Center directly above the inventory table.
 * Shows pending requisitions/delivered dept POs to issue and POs to receive, matching the sidebar badge.
 */
export function renderAttachmentsConfigUI() {
    const cfg = state.attachmentsConfig || {};
    const cloudEl = document.getElementById('attach-cloud-name');
    const presetEl = document.getElementById('attach-upload-preset');
    const folderEl = document.getElementById('attach-cloud-folder');
    const statusEl = document.getElementById('attachments-config-status');
    if (cloudEl && !cloudEl.matches(':focus')) cloudEl.value = cfg.cloudName || '';
    if (presetEl && !presetEl.matches(':focus')) presetEl.value = cfg.uploadPreset || '';
    if (folderEl && !folderEl.matches(':focus')) folderEl.value = cfg.folder || 'hotel-po-attachments';
    if (statusEl) {
        const ready = Boolean(cfg.cloudName && cfg.uploadPreset);
        statusEl.textContent = ready ? `Ready (${cfg.cloudName})` : 'Not configured';
        statusEl.className = ready
            ? 'text-[11px] font-semibold text-emerald-600 dark:text-emerald-400'
            : 'text-[11px] font-semibold text-gray-500 dark:text-gray-400';
    }
}

export function renderEmailConfigUI() {
    const cfg = state.emailConfig || {};
    const enabledEl = document.getElementById('email-enabled');
    const svcEl = document.getElementById('email-service-id');
    const tplEl = document.getElementById('email-template-id');
    const keyEl = document.getElementById('email-public-key');
    const gmEl = document.getElementById('email-gm-address');
    const finEl = document.getElementById('email-finance-address');
    const statusEl = document.getElementById('email-config-status');
    if (enabledEl && !enabledEl.matches(':focus')) enabledEl.checked = cfg.enabled === true;
    if (svcEl && !svcEl.matches(':focus')) svcEl.value = cfg.serviceId || '';
    if (tplEl && !tplEl.matches(':focus')) tplEl.value = cfg.templateId || '';
    if (keyEl && !keyEl.matches(':focus')) keyEl.value = cfg.publicKey || '';
    if (gmEl && !gmEl.matches(':focus')) gmEl.value = cfg.gmEmail || '';
    if (finEl && !finEl.matches(':focus')) finEl.value = cfg.financeEmail || '';
    if (statusEl) {
        const ready = Boolean(cfg.enabled === true && cfg.serviceId && cfg.templateId && cfg.publicKey);
        statusEl.textContent = ready ? 'EmailJS active' : 'Disabled (mailto fallback active)';
        statusEl.className = ready
            ? 'text-[11px] font-semibold text-emerald-600 dark:text-emerald-400'
            : 'text-[11px] font-semibold text-gray-500 dark:text-gray-400';
    }
}

export function renderReplenishmentBanner() {
    const banner = document.getElementById('replenishment-banner');
    if (!banner) return;
    const canSee = hasPermission(state.userRole, 'create_request') &&
        (hasPermission(state.userRole, 'manage_inventory') || hasPermission(state.userRole, 'place_purchase_orders') || ['General Manager', 'System Administrator', 'Storekeeper'].includes(normalizeRole(state.userRole)));
    if (!canSee) {
        banner.classList.add('hidden');
        banner.innerHTML = '';
        return;
    }
    const { suggestions, skippedOpenCount } = computeReplenishmentSuggestions({
        inventoryItems: state.inventoryItemsCache || [],
        requests: state.allRequestsCache || []
    });
    if (suggestions.length === 0 && skippedOpenCount === 0) {
        banner.classList.add('hidden');
        banner.innerHTML = '';
        return;
    }
    const previewNames = suggestions.slice(0, 4).map(s => `${s.item.name} (${s.suggestedQty})`).join(', ');
    banner.classList.remove('hidden');
    banner.innerHTML = `
        <div class="p-3 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/25 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="min-w-0">
                <div class="font-bold text-sky-900 dark:text-sky-200 flex items-center gap-1.5">
                    <i class="fas fa-boxes text-sky-600 dark:text-sky-400"></i>
                    Auto-Replenishment Rule: ${suggestions.length} item(s) need a restock PO${skippedOpenCount > 0 ? ` (${skippedOpenCount} already on open PO)` : ''}
                </div>
                ${suggestions.length > 0 ? `<div class="text-[11px] text-sky-800/80 dark:text-sky-300/80 truncate max-w-xl mt-0.5">${escapeHtml(previewNames)}${suggestions.length > 4 ? ` +${suggestions.length - 4} more` : ''}</div>` : `<div class="text-[11px] text-sky-800/80 dark:text-sky-300/80 mt-0.5">All low-stock items are already covered by an open Purchase Order (duplicate protection active).</div>`}
            </div>
            ${suggestions.length > 0 ? `<button type="button" id="auto-replenish-po-btn" class="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-md font-semibold shadow-sm transition-colors shrink-0"><i class="fas fa-magic mr-1.5"></i>Create Draft Restock PO</button>` : ''}
        </div>
    `;
}

export function renderStoreOperations() {
    renderReplenishmentBanner();
    const container = document.getElementById('store-operations-action-center');
    if (!container) return;

    const canIssueStore = hasPermission(state.userRole, 'issue_store_stock');
    const canReceiveStore = hasPermission(state.userRole, 'receive_po_goods');
    if (!canIssueStore && !canReceiveStore) {
        container.classList.add('hidden');
        container.innerHTML = '';
        return;
    }

    const requests = state.allRequestsCache || [];
    const requisitionsToIssue = canIssueStore
        ? requests.filter(r =>
            ((r.status === 'Approved' || r.status === 'Partially Issued') &&
            !isExternalOrder(r)) ||
            isPendingDepartmentHandoverPO(r)
        )
        : [];
    const posToReceive = canReceiveStore
        ? requests.filter(r =>
            isPurchaseRequest(r) &&
            (r.status === 'Ordered' || r.status === 'Partially Received')
        )
        : [];

    const totalCount = requisitionsToIssue.length + posToReceive.length;
    if (totalCount === 0) {
        container.classList.add('hidden');
        container.innerHTML = '';
        return;
    }

    container.classList.remove('hidden');
    container.innerHTML = `
        <div class="bg-gradient-to-r from-amber-50 to-orange-50 dark:from-gray-800 dark:to-gray-800/95 border border-amber-200 dark:border-amber-800/60 rounded-xl p-4 shadow-sm">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-amber-200/80 dark:border-gray-700 gap-2">
                <div class="flex items-center space-x-2.5">
                    <span class="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500 text-white shadow-sm">
                        <i class="fas fa-bell mr-1.5 animate-pulse"></i> ${totalCount} Action${totalCount === 1 ? '' : 's'} Required
                    </span>
                    <h3 class="font-bold text-gray-900 dark:text-gray-100 text-sm md:text-base">Store Operations Queue</h3>
                </div>
                <div class="text-xs text-gray-500 dark:text-gray-400">
                    Requests waiting for warehouse issuance or vendor receipt (matches your sidebar badge: <strong>${totalCount}</strong>)
                </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3.5">
                <!-- Requisitions to Issue (Stock Down) -->
                <div class="bg-white dark:bg-gray-750/70 rounded-lg p-3 border border-emerald-200 dark:border-emerald-800/40">
                    <div class="flex items-center justify-between mb-2 pb-1.5 border-b border-gray-150 dark:border-gray-700">
                        <div class="flex items-center space-x-2">
                            <span class="w-6 h-6 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-xs font-bold">
                                <i class="fas fa-dolly"></i>
                            </span>
                            <span class="text-xs font-bold text-gray-800 dark:text-gray-100 uppercase tracking-wide">Approved Requisitions to Issue (${requisitionsToIssue.length})</span>
                        </div>
                    </div>
                    ${requisitionsToIssue.length === 0 ? `
                        <p class="text-xs text-gray-400 py-3 text-center">No requisitions currently waiting for issue.</p>
                    ` : `
                        <div class="space-y-2 max-h-56 overflow-y-auto pr-1">
                            ${requisitionsToIssue.map(r => {
                                const itemCount = (r.items || []).length;
                                const itemsSummary = (r.items || []).slice(0, 2).map(it => `${Number(it.quantity || 0)}x ${it.name}`).join(', ') + (itemCount > 2 ? ` +${itemCount - 2} more` : '');
                                return `
                                    <div class="p-2.5 rounded-lg bg-gray-50 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600 flex items-center justify-between text-xs gap-2">
                                        <div class="min-w-0 flex-1">
                                            <div class="flex items-center space-x-1.5 font-semibold text-gray-900 dark:text-gray-100">
                                                <span>#${escapeHtml(r.id.slice(-6).toUpperCase())}</span>
                                                <span class="text-gray-400">•</span>
                                                <span class="text-emerald-700 dark:text-emerald-300 font-bold">${escapeHtml(r.department || 'Hotel')}</span>
                                            </div>
                                            <div class="text-[11px] text-gray-500 dark:text-gray-400 truncate mt-0.5" title="${escapeHtml(itemsSummary)}">${escapeHtml(itemsSummary)}</div>
                                        </div>
                                        <button data-id="${escapeHtml(r.id)}" class="issue-req-btn shrink-0 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md text-xs font-bold flex items-center transition-colors shadow-sm" title="Issue items to department">
                                            <i class="fas fa-dolly mr-1"></i> Issue Items
                                        </button>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    `}
                </div>

                <!-- Purchase Orders to Receive (Stock Up) -->
                <div class="bg-white dark:bg-gray-750/70 rounded-lg p-3 border border-blue-200 dark:border-blue-800/40">
                    <div class="flex items-center justify-between mb-2 pb-1.5 border-b border-gray-150 dark:border-gray-700">
                        <div class="flex items-center space-x-2">
                            <span class="w-6 h-6 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 flex items-center justify-center text-xs font-bold">
                                <i class="fas fa-truck-loading"></i>
                            </span>
                            <span class="text-xs font-bold text-gray-800 dark:text-gray-100 uppercase tracking-wide">Ordered POs to Receive (${posToReceive.length})</span>
                        </div>
                    </div>
                    ${posToReceive.length === 0 ? `
                        <p class="text-xs text-gray-400 py-3 text-center">No purchase orders currently awaiting receipt.</p>
                    ` : `
                        <div class="space-y-2 max-h-56 overflow-y-auto pr-1">
                            ${posToReceive.map(r => {
                                const itemCount = (r.items || []).length;
                                const itemsSummary = (r.items || []).slice(0, 2).map(it => `${Number(it.quantity || 0)}x ${it.name}`).join(', ') + (itemCount > 2 ? ` +${itemCount - 2} more` : '');
                                return `
                                    <div class="p-2.5 rounded-lg bg-gray-50 dark:bg-gray-700/60 border border-gray-200 dark:border-gray-600 flex items-center justify-between text-xs gap-2">
                                        <div class="min-w-0 flex-1">
                                            <div class="flex items-center space-x-1.5 font-semibold text-gray-900 dark:text-gray-100">
                                                <span>#${escapeHtml(r.id.slice(-6).toUpperCase())}</span>
                                                <span class="text-gray-400">•</span>
                                                <span class="text-blue-700 dark:text-blue-300 font-bold">${escapeHtml(r.supplier || 'Vendor')}</span>
                                            </div>
                                            <div class="text-[11px] text-gray-500 dark:text-gray-400 truncate mt-0.5" title="${escapeHtml(itemsSummary)}">${escapeHtml(itemsSummary)}</div>
                                        </div>
                                        <button data-id="${escapeHtml(r.id)}" class="receive-po-goods-btn shrink-0 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-bold flex items-center transition-colors shadow-sm" title="Receive delivered goods into store">
                                            <i class="fas fa-truck-loading mr-1"></i> Receive Goods
                                        </button>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    `}
                </div>
            </div>
        </div>
    `;
}

// ============================================================================
// Shared Table Pagination Bar Helper
// ============================================================================

export function renderTablePaginationBar(containerId, {
    page = 1,
    pageSize = 25,
    totalItems = 0,
    tableKey = '',
    hasMoreCloud = false,
    loadMoreBtnId = '',
    loadMoreLabel = 'Load Older Records'
}) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (totalItems === 0 && !hasMoreCloud) {
        container.innerHTML = '';
        return;
    }

    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const startItem = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
    const endItem = Math.min(totalItems, safePage * pageSize);

    const showPaging = totalItems > pageSize;
    if (!showPaging && !hasMoreCloud) {
        container.innerHTML = totalItems > 10
            ? `<div class="text-xs text-gray-500 dark:text-gray-400 px-1">Showing ${totalItems} record${totalItems === 1 ? '' : 's'}</div>`
            : '';
        return;
    }

    container.innerHTML = `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 px-1 text-xs text-gray-600 dark:text-gray-300">
            <div>
                Showing <strong>${startItem}–${endItem}</strong> of <strong>${totalItems}</strong> loaded${hasMoreCloud ? '+' : ''}
            </div>
            <div class="flex flex-wrap items-center gap-2">
                ${hasMoreCloud && loadMoreBtnId ? `
                    <button type="button" id="${escapeHtml(loadMoreBtnId)}" class="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-700 rounded font-semibold transition-colors">
                        <i class="fas fa-cloud-download-alt mr-1"></i>${escapeHtml(loadMoreLabel)}
                    </button>
                ` : ''}
                ${showPaging ? `
                    <div class="inline-flex items-center rounded border border-gray-200 dark:border-gray-600 overflow-hidden bg-white dark:bg-gray-700">
                        <button type="button" class="table-page-btn px-2.5 py-1 hover:bg-gray-100 dark:hover:bg-gray-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors" data-table="${escapeHtml(tableKey)}" data-dir="prev" ${safePage <= 1 ? 'disabled' : ''}>
                            <i class="fas fa-chevron-left"></i>
                        </button>
                        <span class="px-3 py-1 font-semibold border-x border-gray-200 dark:border-gray-600">Page ${safePage} / ${totalPages}</span>
                        <button type="button" class="table-page-btn px-2.5 py-1 hover:bg-gray-100 dark:hover:bg-gray-600 disabled:opacity-40 disabled:cursor-not-allowed transition-colors" data-table="${escapeHtml(tableKey)}" data-dir="next" ${safePage >= totalPages ? 'disabled' : ''}>
                            <i class="fas fa-chevron-right"></i>
                        </button>
                    </div>
                ` : ''}
            </div>
        </div>
    `;
}

// ============================================================================
// Admin Backup, AES-256 Encryption & Cloudinary UI Rendering
// ============================================================================

function formatBytesShort(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function updateAdminBackupReminder() {
    const banner = document.getElementById('admin-backup-reminder');
    if (!banner) return;

    if (!hasPermission(state.userRole, 'manage_backups')) {
        banner.classList.add('hidden');
        banner.innerHTML = '';
        return;
    }

    const cfg = state.backupConfig || {};
    const thresholdDays = Math.max(1, Number(cfg.backupReminderDays || 7));
    const lastTs = cfg.lastBackupAt?.toDate
        ? cfg.lastBackupAt.toDate()
        : (cfg.lastBackupAtIso ? new Date(cfg.lastBackupAtIso) : null);

    let needsWarning = false;
    let message = '';
    if (!lastTs || Number.isNaN(lastTs.getTime())) {
        needsWarning = true;
        message = 'No full database backup has been recorded yet. Create an encrypted local or Cloudinary backup in Settings.';
    } else {
        const ageDays = (Date.now() - lastTs.getTime()) / (1000 * 60 * 60 * 24);
        if (ageDays > thresholdDays) {
            needsWarning = true;
            message = `Last database backup was ${Math.floor(ageDays)} day(s) ago (threshold: ${thresholdDays} days). Download or sync an encrypted backup.`;
        }
    }

    if (!needsWarning) {
        banner.classList.add('hidden');
        banner.innerHTML = '';
        return;
    }

    banner.classList.remove('hidden');
    banner.innerHTML = `
        <div class="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-sm">
            <div class="flex items-start space-x-2.5 text-xs text-amber-900 dark:text-amber-200">
                <i class="fas fa-shield-alt text-amber-600 dark:text-amber-400 text-base mt-0.5 shrink-0"></i>
                <div>
                    <span class="font-bold block text-sm">Admin Backup Reminder</span>
                    <span>${escapeHtml(message)}</span>
                </div>
            </div>
            <button type="button" id="goto-backup-settings-btn" class="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold whitespace-nowrap shadow-sm">
                <i class="fas fa-database mr-1.5"></i> Open Backup & Recovery
            </button>
        </div>
    `;
}

export function renderBackupSectionUI() {
    const statusBadge = document.getElementById('backup-health-badge');
    const historyContainer = document.getElementById('backup-history-container');
    if (!statusBadge && !historyContainer) return;

    const cfg = state.backupConfig || {};
    const cloudInput = document.getElementById('backup-cloud-name');
    const presetInput = document.getElementById('backup-upload-preset');
    const folderInput = document.getElementById('backup-cloud-folder');
    const daysInput = document.getElementById('backup-reminder-days');

    if (cloudInput && !cloudInput.matches(':focus')) cloudInput.value = cfg.cloudinaryCloudName || '';
    if (presetInput && !presetInput.matches(':focus')) presetInput.value = cfg.cloudinaryUploadPreset || '';
    if (folderInput && !folderInput.matches(':focus')) folderInput.value = cfg.cloudinaryFolder || 'hotel-po-backups';
    if (daysInput && !daysInput.matches(':focus')) daysInput.value = cfg.backupReminderDays || 7;

    if (statusBadge) {
        const lastTs = cfg.lastBackupAt?.toDate
            ? cfg.lastBackupAt.toDate()
            : (cfg.lastBackupAtIso ? new Date(cfg.lastBackupAtIso) : null);
        const thresholdDays = Math.max(1, Number(cfg.backupReminderDays || 7));
        if (!lastTs || Number.isNaN(lastTs.getTime())) {
            statusBadge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200';
            statusBadge.textContent = 'No Backup Recorded Yet';
        } else {
            const ageDays = (Date.now() - lastTs.getTime()) / (1000 * 60 * 60 * 24);
            const dateLabel = lastTs.toLocaleString();
            if (ageDays > thresholdDays) {
                statusBadge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200';
                statusBadge.textContent = `Overdue — Last: ${dateLabel}`;
            } else {
                statusBadge.className = 'px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200';
                statusBadge.textContent = `Protected — Last: ${dateLabel}`;
            }
        }
    }

    if (historyContainer) {
        const logs = state.backupLogsCache || [];
        if (logs.length === 0) {
            historyContainer.innerHTML = `<div class="text-center py-6 text-xs text-gray-400">No backup runs recorded yet. Use Local Download or Encrypted Cloudinary Backup above.</div>`;
        } else {
            historyContainer.innerHTML = `
                <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                    <thead class="bg-gray-50 dark:bg-gray-750 text-gray-500 dark:text-gray-400 uppercase">
                        <tr>
                            <th class="px-3 py-2 text-left">Date</th>
                            <th class="px-3 py-2 text-left">Destination</th>
                            <th class="px-3 py-2 text-left">Security</th>
                            <th class="px-3 py-2 text-center">Records</th>
                            <th class="px-3 py-2 text-right">Size</th>
                            <th class="px-3 py-2 text-left">By</th>
                            <th class="px-3 py-2 text-right">Actions</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-gray-150 dark:divide-gray-700 bg-white dark:bg-gray-800">
                        ${logs.map(log => {
                            const dt = log.createdAt?.toDate ? log.createdAt.toDate().toLocaleString() : (log.createdAtIso ? new Date(log.createdAtIso).toLocaleString() : 'Just now');
                            const isCloud = log.provider === 'cloudinary';
                            const destBadge = isCloud
                                ? `<span class="inline-flex items-center px-2 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200 font-semibold"><i class="fas fa-cloud mr-1"></i>Cloudinary Raw</span>`
                                : `<span class="inline-flex items-center px-2 py-0.5 rounded bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-200 font-semibold"><i class="fas fa-laptop mr-1"></i>Local File</span>`;
                            const secBadge = log.encrypted
                                ? `<span class="inline-flex items-center px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200 font-semibold"><i class="fas fa-lock mr-1"></i>AES-256-GCM</span>`
                                : `<span class="inline-flex items-center px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200 font-semibold"><i class="fas fa-unlock mr-1"></i>Plain JSON</span>`;
                            const cloudAction = isCloud && log.secureUrl
                                ? `<button type="button" class="restore-cloudinary-log-btn px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-[11px] font-semibold mr-1" data-url="${escapeHtml(log.secureUrl)}"><i class="fas fa-undo mr-1"></i>Load</button>
                                   <a href="${escapeHtml(log.secureUrl)}" target="_blank" rel="noopener noreferrer" class="px-2 py-1 border border-gray-300 dark:border-gray-600 rounded text-[11px] text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700" title="Download encrypted blob"><i class="fas fa-external-link-alt"></i></a>`
                                : `<span class="text-gray-400 italic">Saved on Admin PC</span>`;
                            return `
                                <tr class="hover:bg-gray-50 dark:hover:bg-gray-750">
                                    <td class="px-3 py-2 whitespace-nowrap text-gray-700 dark:text-gray-300">${escapeHtml(dt)}</td>
                                    <td class="px-3 py-2 whitespace-nowrap">${destBadge}</td>
                                    <td class="px-3 py-2 whitespace-nowrap">${secBadge}</td>
                                    <td class="px-3 py-2 text-center font-bold text-gray-800 dark:text-gray-200">${Number(log.totalDocs || 0)}</td>
                                    <td class="px-3 py-2 text-right whitespace-nowrap text-gray-600 dark:text-gray-400">${escapeHtml(formatBytesShort(log.bytes))}</td>
                                    <td class="px-3 py-2 whitespace-nowrap text-gray-500 dark:text-gray-400">${escapeHtml(log.createdByEmail || 'Admin')}</td>
                                    <td class="px-3 py-2 text-right whitespace-nowrap">${cloudAction}</td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            `;
        }
    }
}

export function renderRestorePreview() {
    const container = document.getElementById('restore-preview-container');
    if (!container) return;

    const pending = state.pendingRestoreData;
    if (!pending) {
        container.classList.add('hidden');
        container.innerHTML = '';
        return;
    }

    const summary = pending.summary || {};
    const counts = summary.counts || {};
    const colNames = Object.keys(counts);

    container.classList.remove('hidden');
    container.innerHTML = `
        <div class="mt-4 p-4 rounded-lg border-2 border-indigo-300 dark:border-indigo-700 bg-indigo-50/70 dark:bg-indigo-950/30 space-y-3 text-xs">
            <div class="flex flex-wrap justify-between items-center gap-2">
                <div>
                    <div class="font-bold text-sm text-indigo-900 dark:text-indigo-200 flex items-center">
                        <i class="fas fa-check-circle text-emerald-600 mr-1.5"></i> Backup Verified & Ready to Restore
                    </div>
                    <div class="text-gray-600 dark:text-gray-300 mt-0.5">
                        Property: <strong>${escapeHtml(summary.hotelName)}</strong> • Exported: <strong>${escapeHtml(summary.exportedAt ? new Date(summary.exportedAt).toLocaleString() : 'N/A')}</strong> • Source: <strong>${escapeHtml(pending.sourceLabel || 'Backup File')}</strong> ${pending.wasEncrypted ? '• <span class="text-emerald-700 dark:text-emerald-300 font-semibold"><i class="fas fa-lock mr-0.5"></i>AES-256 Verified</span>' : ''}
                    </div>
                </div>
                <button type="button" id="restore-cancel-btn" class="text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200 underline">Clear Preview</button>
            </div>

            <div>
                <div class="font-semibold text-gray-700 dark:text-gray-200 mb-1.5">Select collections to merge/restore (total ${Number(summary.totalDocs || 0)} documents):</div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    ${colNames.map(col => `
                        <label class="flex items-center p-2 rounded bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 cursor-pointer">
                            <input type="checkbox" class="restore-collection-cb mr-2 rounded text-indigo-600" value="${escapeHtml(col)}" checked>
                            <span class="font-medium text-gray-800 dark:text-gray-100">${escapeHtml(col)}</span>
                            <span class="ml-auto text-[11px] font-bold text-indigo-600 dark:text-indigo-400">${Number(counts[col] || 0)}</span>
                        </label>
                    `).join('')}
                </div>
            </div>

            <div class="p-2.5 rounded bg-white/80 dark:bg-gray-800/70 border border-indigo-200 dark:border-indigo-800 text-[11px] text-gray-600 dark:text-gray-300">
                <i class="fas fa-info-circle text-indigo-500 mr-1"></i>
                Existing documents are safely merged cleanly; immutable <code>stock_movements</code> entries already in Firestore are preserved untouched (only missing ledger entries are inserted).
            </div>

            <div class="flex justify-end">
                <button type="button" id="restore-execute-btn" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold rounded-lg text-xs shadow-sm">
                    <i class="fas fa-upload mr-1.5"></i> Execute Restore Now
                </button>
            </div>
        </div>
    `;
}

// ============================================================================
// Approved Vendors & Suppliers Directory UI
// ============================================================================

function buildPaymentTermsOptions(selectedValue = DEFAULT_PAYMENT_TERM) {
    const normalized = normalizePaymentTerm(selectedValue);
    const options = PAYMENT_TERMS.includes(normalized) ? PAYMENT_TERMS : [normalized, ...PAYMENT_TERMS];
    return options.map(t => {
        const label = isCreditPaymentTerm(t) && !/\bcredit\b/i.test(t) ? `${t} (Credit)` : t;
        return `<option value="${escapeHtml(t)}" ${t === normalized ? 'selected' : ''}>${escapeHtml(label)}</option>`;
    }).join('');
}

export function renderVendorsTable(vendors, searchTerm = '') {
    const tbody = document.getElementById('vendors-table');
    const emptyEl = document.getElementById('vendors-empty');
    if (!tbody || !emptyEl) return;

    const canManage = hasPermission(state.userRole, 'manage_vendors');
    let list = [...(vendors || state.vendorsCache || [])];

    if (searchTerm) {
        const lc = searchTerm.toLowerCase();
        list = list.filter(v =>
            (v.name || '').toLowerCase().includes(lc) ||
            (v.tinNumber || '').toLowerCase().includes(lc) ||
            (v.contactPerson || '').toLowerCase().includes(lc) ||
            (v.phone || '').toLowerCase().includes(lc) ||
            (v.category || '').toLowerCase().includes(lc)
        );
    }

    if (list.length === 0) {
        tbody.innerHTML = '';
        emptyEl.classList.remove('hidden');
        renderTablePaginationBar('vendors-pagination', {
            page: 1,
            pageSize: state.vendorsUiPageSize,
            totalItems: 0,
            tableKey: 'vendors'
        });
        return;
    }

    emptyEl.classList.add('hidden');
    const pageSize = state.vendorsUiPageSize || 25;
    const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
    state.vendorsUiPage = Math.min(Math.max(1, state.vendorsUiPage || 1), totalPages);
    const startIdx = (state.vendorsUiPage - 1) * pageSize;
    const pageRows = list.slice(startIdx, startIdx + pageSize);

    // Pre-compute PO counts & unpaid credit balances by vendorId or supplier name
    const poCountsByVendor = new Map();
    const unpaidCreditsByVendor = new Map();
    (state.allRequestsCache || []).forEach(r => {
        if (!isExternalOrder(r)) return;
        if (r.vendorId) poCountsByVendor.set(r.vendorId, (poCountsByVendor.get(r.vendorId) || 0) + 1);
        else if (r.supplier) {
            const k = `name:${r.supplier.trim().toLowerCase()}`;
            poCountsByVendor.set(k, (poCountsByVendor.get(k) || 0) + 1);
        }
        if (isUnpaidCreditPO(r)) {
            const s = computePaymentSummary(r);
            const rVendors = extractRequestVendors(r);
            const keys = new Set();
            if (r.vendorId) keys.add(r.vendorId);
            rVendors.forEach(rv => {
                if (rv.vendorId) keys.add(rv.vendorId);
                else if (rv.name) keys.add(`name:${rv.name.trim().toLowerCase()}`);
            });
            if (keys.size === 0 && r.supplier) keys.add(`name:${r.supplier.trim().toLowerCase()}`);
            keys.forEach(k => {
                const cur = unpaidCreditsByVendor.get(k) || { count: 0, balance: 0, overdue: false };
                cur.count += 1;
                cur.balance = roundQty(cur.balance + s.balanceDue, 2);
                if (s.isOverdue) cur.overdue = true;
                unpaidCreditsByVendor.set(k, cur);
            });
        }
    });

    tbody.innerHTML = pageRows.map(v => {
        const isActive = (v.status || 'Active') !== 'Inactive';
        const vNameKey = `name:${(v.name || '').trim().toLowerCase()}`;
        const poCount = poCountsByVendor.get(v.id) ?? poCountsByVendor.get(vNameKey) ?? Number(v.orderCount || 0);
        const normTerms = normalizePaymentTerm(v.paymentTerms);
        const vCredit = unpaidCreditsByVendor.get(v.id) || unpaidCreditsByVendor.get(vNameKey) || null;
        const vCreditBadge = vCredit
            ? `<div class="mt-0.5"><span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold ${vCredit.overdue ? 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200 border border-rose-300 dark:border-rose-700' : 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 border border-amber-300 dark:border-amber-700'}"><i class="fas fa-credit-card text-[8px]"></i>${vCredit.count} Unpaid: ${money(vCredit.balance)}${vCredit.overdue ? ' LATE' : ''}</span></div>`
            : (isCreditPaymentTerm(normTerms) ? `<div class="mt-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300">Credit Terms</div>` : '');
        const safeId = escapeHtml(v.id);
        const normRole = normalizeRole(state.userRole);
        const canDeleteVendor = normRole === 'System Administrator' || normRole === 'General Manager';
        const actionsCell = canManage ? `
            <td class="px-4 py-3 whitespace-nowrap text-right text-xs">
                <div class="inline-flex items-center space-x-1">
                    <button type="button" data-id="${safeId}" class="edit-vendor-btn p-1.5 text-hotel-accent hover:text-hotel-secondary hover:bg-blue-50 dark:hover:bg-gray-700 rounded transition-colors" title="Edit Vendor"><i class="fas fa-edit"></i></button>
                    ${canDeleteVendor ? `<button type="button" data-id="${safeId}" class="delete-vendor-btn p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded transition-colors" title="Delete Vendor"><i class="fas fa-trash"></i></button>` : ''}
                </div>
            </td>` : '';

        const sc = computeVendorScorecard(state.allRequestsCache || [], v.id) || computeVendorScorecard(state.allRequestsCache || [], v.name);
        const scFinal = (sc && sc.orderCount > 0) ? sc : computeVendorScorecard(state.allRequestsCache || [], v.name);
        const scoreCls = scFinal.score === null
            ? 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300'
            : (scFinal.score >= 85 ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200' : (scFinal.score >= 65 ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200' : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200'));
        const scoreTitle = scFinal.orderCount > 0
            ? `On-Time: ${scFinal.onTimePct !== null ? scFinal.onTimePct + '%' : 'N/A'} | Rejection/Damage: ${scFinal.rejectionPct}% | Avg Lead: ${scFinal.avgLeadDays !== null ? scFinal.avgLeadDays + 'd' : 'N/A'} | Price Var: ${scFinal.priceVariancePct}%`
            : 'No orders scored yet';
        return `
            <tr class="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors ${isActive ? '' : 'opacity-60'}">
                <td class="px-4 py-3">
                    <div class="font-semibold text-gray-900 dark:text-gray-100">${escapeHtml(v.name)}</div>
                    ${v.email ? `<div class="text-[11px] text-gray-500 dark:text-gray-400">${escapeHtml(v.email)}</div>` : ''}
                </td>
                <td class="px-4 py-3 whitespace-nowrap text-xs font-mono text-gray-700 dark:text-gray-300">${escapeHtml(v.tinNumber || '—')}</td>
                <td class="px-4 py-3 text-xs">
                    <div class="text-gray-800 dark:text-gray-200 font-medium">${escapeHtml(v.contactPerson || '—')}</div>
                    <div class="text-gray-500 dark:text-gray-400">${escapeHtml(v.phone || '')}</div>
                </td>
                <td class="px-4 py-3 whitespace-nowrap text-xs text-gray-700 dark:text-gray-300">${escapeHtml(v.category || 'General')}</td>
                <td class="px-4 py-3 whitespace-nowrap text-xs font-semibold text-indigo-700 dark:text-indigo-300">${escapeHtml(normTerms)}${vCreditBadge}</td>
                <td class="px-4 py-3 whitespace-nowrap text-center text-xs font-bold text-gray-800 dark:text-gray-200">${poCount}</td>
                <td class="px-4 py-3 whitespace-nowrap text-center text-xs"><span class="px-2 py-0.5 rounded-full font-bold text-[10px] ${scoreCls}" title="${escapeHtml(scoreTitle)}">${scFinal.score !== null ? `${scFinal.score}` : '—'}</span></td>
                <td class="px-4 py-3 whitespace-nowrap text-xs">
                    <span class="px-2 py-0.5 rounded-full font-semibold ${isActive ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200' : 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300'}">${isActive ? 'Active' : 'Inactive'}</span>
                </td>
                ${actionsCell}
            </tr>
        `;
    }).join('');

    renderTablePaginationBar('vendors-pagination', {
        page: state.vendorsUiPage,
        pageSize,
        totalItems: list.length,
        tableKey: 'vendors'
    });
    updateUIVisibility();
}

export function showVendorModal(vendor = null) {
    const modal = document.getElementById('vendor-modal');
    if (!modal) return;

    const cats = ['General / Multi-Category', ...INVENTORY_CATEGORIES];
    const selectedCat = vendor?.category || 'General / Multi-Category';
    const selectedTerms = normalizePaymentTerm(vendor?.paymentTerms);
    const selectedStatus = vendor?.status || 'Active';

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-lg transition-colors duration-300 overflow-hidden mx-4 max-h-[92vh] flex flex-col">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <h3 class="text-lg font-bold text-gray-800 dark:text-gray-100 flex items-center">
                    <i class="fas fa-handshake mr-2 text-hotel-accent"></i> ${vendor ? 'Edit Supplier / Vendor' : 'Register New Supplier / Vendor'}
                </h3>
                <button type="button" id="close-vendor-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors" aria-label="Close modal">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <form id="vendor-form" class="p-6 space-y-3.5 overflow-y-auto flex-1">
                <input type="hidden" id="vendor-id" value="${escapeHtml(vendor?.id || '')}">
                <div>
                    <label for="vendor-name" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Vendor / Company Name *</label>
                    <input type="text" id="vendor-name" value="${escapeHtml(vendor?.name || '')}" placeholder="e.g. Bole Wholesale Food Trading PLC" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100" required>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="vendor-tin" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">TIN / Tax ID</label>
                        <input type="text" id="vendor-tin" value="${escapeHtml(vendor?.tinNumber || '')}" placeholder="e.g. 0012345678" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="vendor-category" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Primary Category</label>
                        <select id="vendor-category" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            ${cats.map(c => `<option value="${escapeHtml(c)}" ${c === selectedCat ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="vendor-contact" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Contact Person</label>
                        <input type="text" id="vendor-contact" value="${escapeHtml(vendor?.contactPerson || '')}" placeholder="e.g. Dawit Bekele" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="vendor-phone" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Phone Number</label>
                        <input type="text" id="vendor-phone" value="${escapeHtml(vendor?.phone || '')}" placeholder="e.g. +251 91 123 4567" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                        <label for="vendor-email" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Email</label>
                        <input type="email" id="vendor-email" value="${escapeHtml(vendor?.email || '')}" placeholder="sales@vendor.com" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="vendor-terms" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Payment Terms</label>
                        <select id="vendor-terms" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            ${buildPaymentTermsOptions(selectedTerms)}
                        </select>
                    </div>
                    <div>
                        <label for="vendor-status" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Status</label>
                        <select id="vendor-status" class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            <option value="Active" ${selectedStatus === 'Active' ? 'selected' : ''}>Active</option>
                            <option value="Inactive" ${selectedStatus === 'Inactive' ? 'selected' : ''}>Inactive</option>
                        </select>
                    </div>
                </div>
                <div>
                    <label for="vendor-notes" class="block text-xs font-semibold uppercase tracking-wider text-gray-700 dark:text-gray-300 mb-1">Notes / Bank Account / Delivery Schedule</label>
                    <textarea id="vendor-notes" rows="2" placeholder="Optional delivery days, bank info, or discount agreements..." class="w-full p-2.5 text-sm border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">${escapeHtml(vendor?.notes || '')}</textarea>
                </div>
                <div class="flex justify-end space-x-3 pt-4 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-vendor-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700">Cancel</button>
                    <button type="submit" class="px-5 py-2 bg-hotel-primary hover:bg-hotel-secondary text-white text-sm font-semibold rounded-md shadow-sm">${vendor ? 'Save Vendor' : 'Add Vendor'}</button>
                </div>
            </form>
        </div>
    `;

    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-vendor-modal-btn').addEventListener('click', hideVendorModal);
    document.getElementById('cancel-vendor-modal-btn').addEventListener('click', hideVendorModal);
}

export function hideVendorModal() {
    const modal = document.getElementById('vendor-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Physical Stocktake / Batch Inventory Count Mode UI
// ============================================================================

export function showStocktakeModal() {
    const modal = document.getElementById('stocktake-modal');
    if (!modal) return;

    state.stocktakeDraftCounts = {};
    const cats = [...new Set((state.inventoryItemsCache || []).map(i => i.category || 'Other'))].sort();

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-5xl transition-colors duration-300 overflow-hidden mx-4 max-h-[92vh] flex flex-col">
            <div class="p-5 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center bg-gray-50 dark:bg-gray-750">
                <div class="flex items-center space-x-3">
                    <div class="w-10 h-10 rounded-lg bg-violet-100 dark:bg-violet-900/50 flex items-center justify-center text-violet-600 dark:text-violet-300">
                        <i class="fas fa-clipboard-check text-lg"></i>
                    </div>
                    <div>
                        <h3 class="text-lg font-bold text-gray-900 dark:text-gray-100">Physical Stocktake &amp; Count Sheet</h3>
                        <p class="text-xs text-gray-500 dark:text-gray-400">Print physical count sheets and post verified shelf counts directly into stock &amp; audit ledger.</p>
                    </div>
                </div>
                <button type="button" id="close-stocktake-modal-btn" class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1" aria-label="Close modal">
                    <i class="fas fa-times text-lg"></i>
                </button>
            </div>

            <div class="p-5 overflow-y-auto flex-1 space-y-4">
                <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-gray-50 dark:bg-gray-750/60 p-3 rounded-lg border border-gray-200 dark:border-gray-700">
                    <div class="flex flex-wrap items-center gap-2">
                        <select id="stocktake-category-filter" class="p-2 text-xs border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 font-semibold">
                            <option value="">All Categories</option>
                            ${cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
                        </select>
                        <input type="text" id="stocktake-search-input" placeholder="Search item..." class="p-2 text-xs border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 w-full sm:w-48">
                        <label class="inline-flex items-center text-xs text-gray-700 dark:text-gray-300 cursor-pointer ml-1" title="Hide System Stock quantities when printing PDF so counters verify blindly">
                            <input type="checkbox" id="stocktake-blind-pdf" class="mr-1.5 rounded text-violet-600">
                            Blind Count Sheet PDF
                        </label>
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <button type="button" id="stocktake-print-pdf-btn" class="px-3.5 py-2 border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-950/40 hover:bg-violet-100 text-violet-700 dark:text-violet-200 rounded-lg text-xs font-semibold flex items-center">
                            <i class="fas fa-print mr-1.5"></i> Print Count Sheet PDF
                        </button>
                        <button type="button" id="stocktake-post-btn" class="px-4 py-2 bg-violet-600 hover:bg-violet-700 text-white rounded-lg text-xs font-semibold shadow-sm flex items-center">
                            <i class="fas fa-check-double mr-1.5"></i> Post Adjustments (<span id="stocktake-changes-count">0</span>)
                        </button>
                    </div>
                </div>

                <div id="stocktake-summary-bar" class="text-xs text-gray-600 dark:text-gray-300 px-1"></div>
                <div id="stocktake-table-container" class="border border-gray-200 dark:border-gray-700 rounded-lg overflow-x-auto"></div>
            </div>

            <div class="p-4 border-t border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-750 flex justify-between items-center text-xs text-gray-500 dark:text-gray-400">
                <span>Blank count fields are left unchanged when posting.</span>
                <button type="button" id="close-stocktake-modal-bottom" class="px-5 py-2 bg-slate-700 hover:bg-slate-800 text-white text-xs font-semibold rounded-md shadow">Close</button>
            </div>
        </div>
    `;

    renderStocktakeRows();
    modal.classList.remove('hidden', 'opacity-0', 'invisible');

    document.getElementById('close-stocktake-modal-btn').addEventListener('click', hideStocktakeModal);
    document.getElementById('close-stocktake-modal-bottom').addEventListener('click', hideStocktakeModal);
    document.getElementById('stocktake-category-filter').addEventListener('change', renderStocktakeRows);
    document.getElementById('stocktake-search-input').addEventListener('input', renderStocktakeRows);
}

export function hideStocktakeModal() {
    const modal = document.getElementById('stocktake-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

function updateStocktakeSummaryCounter() {
    const invMap = new Map((state.inventoryItemsCache || []).map(i => [i.id, i]));
    let entered = 0;
    let changed = 0;
    let netValDiff = 0;

    for (const [id, rawVal] of Object.entries(state.stocktakeDraftCounts || {})) {
        if (rawVal === '' || rawVal === null || rawVal === undefined) continue;
        const item = invMap.get(id);
        if (!item) continue;
        const num = Number(rawVal);
        if (!Number.isFinite(num) || num < 0) continue;
        entered++;
        const diff = roundQty(num - Number(item.stock || 0));
        if (Math.abs(diff) >= 0.001) {
            changed++;
            netValDiff += diff * Number(item.price || 0);
        }
    }

    const cntBadge = document.getElementById('stocktake-changes-count');
    if (cntBadge) cntBadge.textContent = changed;
    const bar = document.getElementById('stocktake-summary-bar');
    if (bar) {
        const diffColor = netValDiff < -0.01 ? 'text-rose-600 dark:text-rose-400' : (netValDiff > 0.01 ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-600 dark:text-gray-400');
        bar.innerHTML = `Counted: <strong>${entered}</strong> item(s) • Variances to Post: <strong>${changed}</strong> • Net Valuation Impact: <strong class="${diffColor}">${netValDiff >= 0 ? '+' : ''}${money(netValDiff)}</strong>`;
    }
}

export function renderStocktakeRows() {
    const container = document.getElementById('stocktake-table-container');
    if (!container) return;

    const catFilter = document.getElementById('stocktake-category-filter')?.value || '';
    const search = (document.getElementById('stocktake-search-input')?.value || '').trim().toLowerCase();

    let items = [...(state.inventoryItemsCache || [])];
    if (catFilter) items = items.filter(i => (i.category || 'Other') === catFilter);
    if (search) items = items.filter(i => (i.name || '').toLowerCase().includes(search) || (i.category || '').toLowerCase().includes(search));

    if (items.length === 0) {
        container.innerHTML = `<div class="text-center py-8 text-xs text-gray-400">No inventory items match the selected category or search filter.</div>`;
        updateStocktakeSummaryCounter();
        return;
    }

    container.innerHTML = `
        <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
            <thead class="bg-gray-50 dark:bg-gray-750 text-gray-500 dark:text-gray-400 uppercase">
                <tr>
                    <th class="px-3 py-2.5 text-left">Item</th>
                    <th class="px-3 py-2.5 text-left">Category</th>
                    <th class="px-3 py-2.5 text-center">System Stock</th>
                    <th class="px-3 py-2.5 text-center">Counted Stock</th>
                    <th class="px-3 py-2.5 text-center">Variance</th>
                </tr>
            </thead>
            <tbody class="divide-y divide-gray-150 dark:divide-gray-700 bg-white dark:bg-gray-800">
                ${items.map(item => {
                    const sys = roundQty(item.stock || 0);
                    const draft = state.stocktakeDraftCounts[item.id];
                    const hasDraft = draft !== undefined && draft !== '';
                    const counted = hasDraft ? roundQty(Number(draft)) : null;
                    const diff = (hasDraft && Number.isFinite(counted)) ? roundQty(counted - sys) : 0;
                    const diffHtml = !hasDraft
                        ? '<span class="text-gray-400">—</span>'
                        : (Math.abs(diff) < 0.001
                            ? '<span class="text-emerald-600 dark:text-emerald-400 font-semibold">0 (Match)</span>'
                            : `<span class="font-bold ${diff > 0 ? 'text-emerald-600' : 'text-rose-600'}">${diff > 0 ? `+${diff}` : diff} ${escapeHtml(item.unit || '')}</span>`);
                    return `
                        <tr class="hover:bg-gray-50 dark:hover:bg-gray-750">
                            <td class="px-3 py-2 font-semibold text-gray-900 dark:text-gray-100">${escapeHtml(item.name)}</td>
                            <td class="px-3 py-2 text-gray-600 dark:text-gray-300">${escapeHtml(item.category || 'General')}</td>
                            <td class="px-3 py-2 text-center font-bold text-gray-700 dark:text-gray-200">${sys} ${escapeHtml(item.unit || '')}</td>
                            <td class="px-3 py-2 text-center">
                                <input type="number" step="any" min="0"
                                    class="stocktake-count-input w-28 p-1.5 text-center font-bold border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-900 dark:text-white"
                                    data-id="${escapeHtml(item.id)}"
                                    data-system="${sys}"
                                    data-unit="${escapeHtml(item.unit || '')}"
                                    placeholder="${sys}"
                                    value="${hasDraft ? escapeHtml(draft) : ''}">
                            </td>
                            <td class="px-3 py-2 text-center stocktake-variance-cell" data-id="${escapeHtml(item.id)}">${diffHtml}</td>
                        </tr>
                    `;
                }).join('')}
            </tbody>
        </table>
    `;

    container.querySelectorAll('.stocktake-count-input').forEach(inp => {
        inp.addEventListener('input', () => {
            const id = inp.dataset.id;
            const raw = inp.value;
            if (raw === '') {
                delete state.stocktakeDraftCounts[id];
            } else {
                state.stocktakeDraftCounts[id] = raw;
            }
            const cell = container.querySelector(`.stocktake-variance-cell[data-id="${id}"]`);
            if (cell) {
                if (raw === '') {
                    cell.innerHTML = '<span class="text-gray-400">—</span>';
                } else {
                    const sys = Number(inp.dataset.system || 0);
                    const diff = roundQty((parseFloat(raw) || 0) - sys);
                    const unit = inp.dataset.unit || '';
                    cell.innerHTML = Math.abs(diff) < 0.001
                        ? '<span class="text-emerald-600 dark:text-emerald-400 font-semibold">0 (Match)</span>'
                        : `<span class="font-bold ${diff > 0 ? 'text-emerald-600' : 'text-rose-600'}">${diff > 0 ? `+${diff}` : diff} ${escapeHtml(unit)}</span>`;
                }
            }
            updateStocktakeSummaryCounter();
        });
    });

    updateStocktakeSummaryCounter();
}

// ============================================================================
// Service Categories & Service Catalog CRUD UI (Flow C — v3.20.0)
// ============================================================================

export function getActiveServiceCategories() {
    return (Array.isArray(state.serviceCategoriesCache) && state.serviceCategoriesCache.length > 0)
        ? state.serviceCategoriesCache
        : [...SERVICE_CATEGORIES];
}

export function refreshServiceCategorySelects() {
    const cats = getActiveServiceCategories();
    const reqCatSel = document.getElementById('req-service-category');
    if (reqCatSel) {
        const prev = reqCatSel.value;
        reqCatSel.innerHTML = cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
        if (prev && cats.includes(prev)) reqCatSel.value = prev;
    }
    const filterSel = document.getElementById('service-catalog-category-filter');
    if (filterSel) {
        const prev = filterSel.value;
        filterSel.innerHTML = `<option value="">All Service Categories</option>` + cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
        if (prev && cats.includes(prev)) filterSel.value = prev;
    }
    refreshReqServiceCatalogDropdown();
}

export function refreshReqServiceCatalogDropdown() {
    const sel = document.getElementById('req-service-catalog-select');
    if (!sel) return;
    const cat = (document.getElementById('req-service-category')?.value || '').trim();
    const allActive = (state.serviceCatalogCache || []).filter(i => (i.status || 'Active') !== 'Inactive');
    const filtered = cat ? allActive.filter(i => (i.category || '') === cat) : allActive;
    const prev = sel.value;
    const opts = filtered.map(i => {
        const feeText = Number(i.defaultCost || 0) > 0 ? money(i.defaultCost) : 'Quote TBD';
        const vendorText = i.vendorName ? ` • ${i.vendorName}` : '';
        return `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)}${escapeHtml(vendorText)} (${escapeHtml(feeText)})</option>`;
    }).join('');
    sel.innerHTML = `<option value="">-- ${filtered.length > 0 ? `Select saved item (${filtered.length})` : 'No saved items in this category yet — enter manually'} --</option>${opts}`;
    if (prev && filtered.some(i => i.id === prev)) sel.value = prev;
}

export function renderServiceCategoriesList() {
    const container = document.getElementById('service-categories-list');
    const countBadge = document.getElementById('service-cat-count-badge');
    if (!container) return;
    const cats = getActiveServiceCategories();
    if (countBadge) countBadge.textContent = String(cats.length);
    const canManage = hasPermission(state.userRole, 'manage_services');
    const countsByCat = new Map();
    (state.serviceCatalogCache || []).forEach(it => {
        const k = String(it.category || '').trim();
        if (k) countsByCat.set(k, (countsByCat.get(k) || 0) + 1);
    });
    container.innerHTML = cats.map(c => {
        const cnt = countsByCat.get(c) || 0;
        const safe = escapeHtml(c);
        return `
            <div class="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-gray-50 dark:hover:bg-gray-750/60">
                <div class="min-w-0 flex-1">
                    <div class="font-semibold text-gray-800 dark:text-gray-100 truncate" title="${safe}">${safe}</div>
                    <div class="text-[10px] text-gray-400">${cnt} catalog item${cnt === 1 ? '' : 's'}</div>
                </div>
                ${canManage ? `
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" class="edit-service-cat-btn p-1.5 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 rounded" data-category="${safe}" title="Rename category"><i class="fas fa-edit"></i></button>
                    <button type="button" class="delete-service-cat-btn p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded" data-category="${safe}" title="Delete category"><i class="fas fa-trash"></i></button>
                </div>` : ''}
            </div>
        `;
    }).join('');
}

export function renderServiceCatalogTable(items = state.serviceCatalogCache || []) {
    const tbody = document.getElementById('service-catalog-table');
    const emptyEl = document.getElementById('service-catalog-empty');
    if (!tbody || !emptyEl) return;
    const search = (document.getElementById('service-catalog-search')?.value || '').trim().toLowerCase();
    const catFilter = (document.getElementById('service-catalog-category-filter')?.value || '').trim();
    const canManage = hasPermission(state.userRole, 'manage_services');
    const canCreate = hasPermission(state.userRole, 'create_request');

    let list = Array.isArray(items) ? [...items] : [];
    if (catFilter) list = list.filter(i => (i.category || '') === catFilter);
    if (search) {
        list = list.filter(i => [i.name, i.category, i.assetReference, i.vendorName, i.inclusions, i.serviceType]
            .some(v => String(v || '').toLowerCase().includes(search)));
    }

    if (list.length === 0) {
        tbody.innerHTML = '';
        emptyEl.classList.remove('hidden');
        return;
    }
    emptyEl.classList.add('hidden');
    tbody.innerHTML = list.map(i => {
        const isActive = (i.status || 'Active') !== 'Inactive';
        const feeHtml = Number(i.defaultCost || 0) > 0 ? money(i.defaultCost) : '<span class="text-amber-600 font-semibold">Quote TBD</span>';
        const safeId = escapeHtml(i.id);
        return `
            <tr class="hover:bg-gray-50 dark:hover:bg-gray-750/60 transition-colors">
                <td class="px-3 py-2.5 align-top">
                    <div class="font-bold text-gray-900 dark:text-gray-100">${escapeHtml(i.name || 'Service')}</div>
                    <div class="text-[11px] text-gray-500 dark:text-gray-400">${escapeHtml(i.assetReference || '—')}${i.nextServiceDue ? ` &bull; Due ${escapeHtml(i.nextServiceDue)}` : ''}</div>
                </td>
                <td class="px-3 py-2.5 align-top">
                    <span class="inline-block px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-200 font-semibold text-[10px]">${escapeHtml(i.category || 'Service')}</span>
                    <div class="text-[10px] text-gray-500 mt-0.5">${escapeHtml(i.serviceType || '')} &bull; ${escapeHtml(i.billingCycle || 'One-Time')}</div>
                </td>
                <td class="px-3 py-2.5 align-top">
                    <div class="font-semibold text-gray-800 dark:text-gray-200">${escapeHtml(i.vendorName || 'Unassigned')}</div>
                    ${i.paymentTerms ? `<div class="text-[10px] text-gray-400">${escapeHtml(normalizePaymentTerm(i.paymentTerms))}</div>` : ''}
                </td>
                <td class="px-3 py-2.5 align-top text-right whitespace-nowrap font-bold">${feeHtml}</td>
                <td class="px-3 py-2.5 align-top max-w-[200px]">
                    <div class="text-[11px] text-gray-600 dark:text-gray-300 line-clamp-2" title="${escapeHtml(i.inclusions || '')}">${escapeHtml(i.inclusions || '—')}</div>
                </td>
                <td class="px-3 py-2.5 align-top text-center">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isActive ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200' : 'bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300'}">${isActive ? 'Active' : 'Inactive'}</span>
                </td>
                <td class="px-3 py-2.5 align-top text-right whitespace-nowrap">
                    <div class="inline-flex items-center gap-1">
                        <button type="button" class="view-asset-history-btn p-1.5 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded" data-asset="${escapeHtml(i.assetReference || '')}" data-name="${escapeHtml(i.name || '')}" title="View Maintenance History & Lifetime Cost"><i class="fas fa-history"></i></button>
                        ${canCreate && isActive ? `<button type="button" class="request-service-item-btn px-2 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded text-[11px] font-semibold" data-id="${safeId}" title="Create Service Order prefilled with this item"><i class="fas fa-plus mr-0.5"></i>Request</button>` : ''}
                        ${canManage ? `<button type="button" class="edit-service-item-btn p-1.5 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded" data-id="${safeId}" title="Edit service item"><i class="fas fa-edit"></i></button>
                        <button type="button" class="delete-service-item-btn p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded" data-id="${safeId}" title="Delete service item"><i class="fas fa-trash"></i></button>` : ''}
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

export function showServiceItemModal(item = null) {
    const modal = document.getElementById('service-item-modal');
    if (!modal) return;
    const isEdit = Boolean(item?.id);
    const cats = getActiveServiceCategories();
    const activeVendors = (state.vendorsCache || []).filter(v => (v.status || 'Active') !== 'Inactive');
    const selectedCat = item?.category || cats[0] || '';
    const vendorOpts = [
        `<option value="">-- Select from Vendor Directory or enter below --</option>`,
        ...activeVendors.map(v => {
            const sel = (item?.vendorId && item.vendorId === v.id) || (item?.vendorName && item.vendorName.toLowerCase() === (v.name || '').toLowerCase()) ? 'selected' : '';
            return `<option value="${escapeHtml(v.id)}" data-name="${escapeHtml(v.name)}" data-terms="${escapeHtml(normalizePaymentTerm(v.paymentTerms))}" ${sel}>${escapeHtml(v.name)}</option>`;
        })
    ].join('');

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-xl mx-4 max-h-[90vh] flex flex-col overflow-hidden">
            <div class="p-5 bg-indigo-700 text-white flex justify-between items-center">
                <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-tools"></i>${isEdit ? 'Edit Service Item / Contract' : 'Add Service Item / Contract'}</h3>
                <button type="button" id="close-service-item-modal-btn" class="text-white/80 hover:text-white" aria-label="Close modal"><i class="fas fa-times text-lg"></i></button>
            </div>
            <form id="service-item-form" class="p-5 space-y-3 overflow-y-auto flex-1 text-xs">
                <input type="hidden" id="svc-cat-item-id" value="${escapeHtml(item?.id || '')}">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div class="sm:col-span-2">
                        <label for="svc-cat-item-name" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Service Item / Asset Name *</label>
                        <input type="text" id="svc-cat-item-name" required value="${escapeHtml(item?.name || '')}" placeholder="e.g. Main Passenger Lift Quarterly AMC, DSTV Premium Package..." class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="svc-cat-item-category" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Service Category *</label>
                        <select id="svc-cat-item-category" required class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            ${cats.map(c => `<option value="${escapeHtml(c)}" ${c === selectedCat ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
                        </select>
                    </div>
                    <div>
                        <label for="svc-cat-item-type" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Service Type *</label>
                        <select id="svc-cat-item-type" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            ${SERVICE_TYPES.map(t => `<option value="${escapeHtml(t)}" ${(item?.serviceType || '') === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
                        </select>
                    </div>
                    <div>
                        <label for="svc-cat-item-asset" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Asset / Room / Plate / Account #</label>
                        <input type="text" id="svc-cat-item-asset" value="${escapeHtml(item?.assetReference || '')}" placeholder="e.g. Plate AA-2-48120, DSTV #4021983" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="svc-cat-item-cycle" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Billing / Renewal Cycle</label>
                        <select id="svc-cat-item-cycle" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            ${SERVICE_BILLING_CYCLES.map(cyc => `<option value="${escapeHtml(cyc)}" ${(item?.billingCycle || 'One-Time') === cyc ? 'selected' : ''}>${escapeHtml(cyc)}</option>`).join('')}
                        </select>
                    </div>
                    <div>
                        <label for="svc-cat-item-vendor-select" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Linked Vendor (Directory)</label>
                        <select id="svc-cat-item-vendor-select" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">${vendorOpts}</select>
                    </div>
                    <div>
                        <label for="svc-cat-item-vendor-name" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Default Vendor / Provider Name</label>
                        <input type="text" id="svc-cat-item-vendor-name" value="${escapeHtml(item?.vendorName || '')}" placeholder="e.g. MultiChoice Ethiopia, Kone Lifts..." class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="svc-cat-item-cost" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Estimated / Contract Fee (${escapeHtml(getHotelSettings().currency)})</label>
                        <input type="number" step="0.01" min="0" id="svc-cat-item-cost" value="${Number(item?.defaultCost || 0)}" placeholder="0 = Quote TBD" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-right font-semibold">
                    </div>
                    <div>
                        <label for="svc-cat-item-terms" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Default Payment Terms</label>
                        <select id="svc-cat-item-terms" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            ${buildPaymentTermsOptions(item?.paymentTerms)}
                        </select>
                    </div>
                    <div>
                        <label for="svc-cat-item-next-due" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Next Service / Renewal Date</label>
                        <input type="date" id="svc-cat-item-next-due" value="${escapeHtml(item?.nextServiceDue || '')}" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label for="svc-cat-item-mileage" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Meter / Mileage (Optional)</label>
                        <input type="text" id="svc-cat-item-mileage" value="${escapeHtml(item?.currentMileage || '')}" placeholder="e.g. 48,200 km" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div class="sm:col-span-2">
                        <label for="svc-cat-item-inclusions" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Inclusions / Covered Scope &amp; Notes</label>
                        <textarea id="svc-cat-item-inclusions" rows="3" placeholder="e.g. Engine oil, oil/air filter replacement, brake pad inspection, 24/7 callout, spare parts excluded..." class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">${escapeHtml(item?.inclusions || '')}</textarea>
                    </div>
                    <div>
                        <label for="svc-cat-item-status" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">Status</label>
                        <select id="svc-cat-item-status" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            <option value="Active" ${(item?.status || 'Active') !== 'Inactive' ? 'selected' : ''}>Active</option>
                            <option value="Inactive" ${item?.status === 'Inactive' ? 'selected' : ''}>Inactive</option>
                        </select>
                    </div>
                </div>
                <div class="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-service-item-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-md font-bold shadow"><i class="fas fa-save mr-1.5"></i>${isEdit ? 'Save Changes' : 'Add Service Item'}</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-service-item-modal-btn')?.addEventListener('click', hideServiceItemModal);
    document.getElementById('cancel-service-item-modal-btn')?.addEventListener('click', hideServiceItemModal);
    document.getElementById('svc-cat-item-vendor-select')?.addEventListener('change', (ev) => {
        const opt = ev.target.selectedOptions?.[0];
        if (opt && opt.value) {
            const nameEl = document.getElementById('svc-cat-item-vendor-name');
            const termsEl = document.getElementById('svc-cat-item-terms');
            if (nameEl && opt.dataset.name) nameEl.value = opt.dataset.name;
            if (termsEl && opt.dataset.terms) termsEl.value = opt.dataset.terms;
        }
    });
}

export function hideServiceItemModal() {
    const modal = document.getElementById('service-item-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function applyServiceCatalogItemToForm(item, { switchSection = false } = {}) {
    if (!item) return;
    if (switchSection) {
        showSection('new-request');
    }
    const svcRadio = document.getElementById('req-type-service');
    if (svcRadio) svcRadio.checked = true;
    syncReqTypeUI('Service Order');

    const draft = buildServiceRequestDraftFromCatalog(item);
    const catEl = document.getElementById('req-service-category');
    const typEl = document.getElementById('req-service-type');
    const assetEl = document.getElementById('req-asset-ref');
    const mileEl = document.getElementById('req-asset-mileage');
    const dueEl = document.getElementById('req-next-service-due');
    const inclEl = document.getElementById('req-service-inclusions');
    const vIdEl = document.getElementById('req-service-vendor-id');
    const vNameEl = document.getElementById('req-service-vendor-name');
    const termsEl = document.getElementById('req-service-payment-terms');
    const purposeEl = document.getElementById('req-purpose');

    if (catEl) {
        if (!Array.from(catEl.options).some(o => o.value === draft.serviceCategory) && draft.serviceCategory) {
            const opt = document.createElement('option');
            opt.value = draft.serviceCategory;
            opt.textContent = draft.serviceCategory;
            catEl.appendChild(opt);
        }
        catEl.value = draft.serviceCategory;
        refreshReqServiceCatalogDropdown();
    }
    const catalogSel = document.getElementById('req-service-catalog-select');
    if (catalogSel && item.id) catalogSel.value = item.id;
    if (typEl) typEl.value = draft.serviceType;
    if (assetEl) assetEl.value = draft.assetReference;
    if (mileEl) mileEl.value = draft.currentMileage;
    if (dueEl) dueEl.value = draft.nextServiceDue;
    if (inclEl) inclEl.value = draft.specification;
    if (vIdEl) vIdEl.value = draft.vendorId;
    if (vNameEl) vNameEl.value = draft.supplier;
    if (termsEl) termsEl.value = draft.paymentTerms;
    if (purposeEl && !purposeEl.value.trim()) purposeEl.value = draft.purpose;

    const container = document.getElementById('items-container');
    if (container && draft.itemName) {
        container.innerHTML = '';
        addRequestItemRow();
        const row = container.querySelector('.item-row');
        if (row) {
            const nameInp = row.querySelector('.item-name');
            const specInp = row.querySelector('.item-spec');
            const qtyInp = row.querySelector('.item-quantity');
            const unitSel = row.querySelector('.item-unit');
            const customUnitInp = row.querySelector('.item-unit-custom');
            const priceInp = row.querySelector('.item-price');
            if (nameInp) nameInp.value = draft.itemName;
            if (specInp) specInp.value = draft.specification;
            if (qtyInp) qtyInp.value = '1';
            if (unitSel) {
                if (Array.from(unitSel.options).some(o => o.value === draft.unit)) {
                    unitSel.value = draft.unit;
                } else {
                    unitSel.value = '__other__';
                    if (customUnitInp) {
                        customUnitInp.classList.remove('hidden');
                        customUnitInp.value = draft.unit;
                    }
                }
            }
            if (draft.priceUnknown) {
                handleItemPriceUnknownToggle(row, true);
            } else if (priceInp) {
                priceInp.value = draft.price.toFixed(2);
                row.dataset.basePrice = draft.price;
            }
            updateItemSubtotal(row);
        }
    }
    updateTotalCost();
    showNotification(`Loaded "${draft.itemName}"${draft.supplier ? ` (${draft.supplier})` : ''} into Service Order form.`);
}

// ============================================================================
// Tier 1 (v3.21.0): 3-Quote RFQ Modal, Asset History Modal & Audit Trail Table
// ============================================================================

export function showRfqModal(req) {
    const modal = document.getElementById('rfq-modal');
    if (!modal || !req) return;
    const curr = getHotelSettings().currency;
    const existing = Array.isArray(req.rfqQuotes) ? req.rfqQuotes : [];
    const activeVendors = (state.vendorsCache || []).filter(v => (v.status || 'Active') !== 'Inactive');
    const datalistOpts = activeVendors.map(v => `<option value="${escapeHtml(v.name)}">`).join('');

    const slotRows = [0, 1, 2].map(idx => {
        const q = existing[idx] || {};
        const selected = q.selected === true ? 'checked' : (idx === 0 && !existing.some(x => x?.selected) ? 'checked' : '');
        return `
            <div class="p-3 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-750/60 space-y-2">
                <div class="flex items-center justify-between gap-2">
                    <span class="font-bold text-gray-800 dark:text-gray-100">Vendor Quote #${idx + 1}${idx === 0 ? ' *' : ''}</span>
                    <label class="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300 font-semibold cursor-pointer">
                        <input type="radio" name="rfq-winner" value="${idx}" class="text-emerald-600 focus:ring-emerald-500" ${selected}>
                        <span>Award / Winner</span>
                    </label>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <div class="sm:col-span-2">
                        <label class="block text-[10px] font-semibold uppercase text-gray-500 mb-0.5">Supplier / Vendor Name</label>
                        <input type="text" list="rfq-vendors-datalist" id="rfq-vendor-${idx}" value="${escapeHtml(q.vendorName || (idx === 0 ? (req.supplier || '') : ''))}" placeholder="e.g. Supplier ${idx + 1} PLC" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                    <div>
                        <label class="block text-[10px] font-semibold uppercase text-gray-500 mb-0.5">Total Quote (${escapeHtml(curr)})</label>
                        <input type="number" step="0.01" min="0" id="rfq-price-${idx}" value="${q.totalPrice !== undefined && q.totalPrice !== null && q.totalPrice !== '' ? Number(q.totalPrice) : ''}" placeholder="0.00" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-right font-semibold">
                    </div>
                    <div>
                        <label class="block text-[10px] font-semibold uppercase text-gray-500 mb-0.5">Delivery Lead Time (Days)</label>
                        <input type="number" min="0" id="rfq-days-${idx}" value="${escapeHtml(q.deliveryDays ?? '')}" placeholder="e.g. 2" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100 text-right">
                    </div>
                    <div class="sm:col-span-2">
                        <label class="block text-[10px] font-semibold uppercase text-gray-500 mb-0.5">Payment Terms</label>
                        <select id="rfq-terms-${idx}" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                            ${buildPaymentTermsOptions(q.paymentTerms || req.paymentTerms)}
                        </select>
                    </div>
                    <div class="sm:col-span-3">
                        <label class="block text-[10px] font-semibold uppercase text-gray-500 mb-0.5">Quote Notes / Warranty / Quality</label>
                        <input type="text" id="rfq-notes-${idx}" value="${escapeHtml(q.notes || '')}" placeholder="e.g. Includes delivery, 1-year warranty, Grade A..." class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    </div>
                </div>
            </div>
        `;
    }).join('');

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-2xl mx-4 max-h-[90vh] flex flex-col overflow-hidden">
            <div class="p-5 bg-sky-700 text-white flex justify-between items-center">
                <div>
                    <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-balance-scale"></i>3-Quote Vendor Comparison (RFQ)</h3>
                    <p class="text-xs text-sky-100 mt-0.5">${escapeHtml(getDisplayRequestRef(req))} &bull; ${escapeHtml(req.department || '')}</p>
                </div>
                <button type="button" id="close-rfq-modal-btn" class="text-white/80 hover:text-white" aria-label="Close RFQ modal"><i class="fas fa-times text-lg"></i></button>
            </div>
            <form id="rfq-form" class="p-5 space-y-3 overflow-y-auto flex-1 text-xs">
                <input type="hidden" id="rfq-request-id" value="${escapeHtml(req.id)}">
                <datalist id="rfq-vendors-datalist">${datalistOpts}</datalist>
                ${slotRows}
                <div>
                    <label for="rfq-justification" class="block text-[10px] font-semibold uppercase text-gray-500 mb-0.5">Winner Selection Justification</label>
                    <textarea id="rfq-justification" rows="2" placeholder="e.g. Selected lowest compliant bid / faster delivery for hotel event..." class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">${escapeHtml(req.rfqJustification || '')}</textarea>
                </div>
                <div class="flex flex-wrap justify-between items-center gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                    ${existing.length > 0 ? `<button type="button" class="download-rfq-pdf-btn px-3 py-2 border border-sky-300 dark:border-sky-700 text-sky-700 dark:text-sky-200 rounded-md font-semibold hover:bg-sky-50 dark:hover:bg-sky-950/40" data-id="${escapeHtml(req.id)}"><i class="fas fa-file-pdf mr-1"></i>Download Bid PDF</button>` : '<span></span>'}
                    <div class="flex gap-2">
                        <button type="button" id="cancel-rfq-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700">Cancel</button>
                        <button type="submit" class="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-md font-bold shadow"><i class="fas fa-save mr-1.5"></i>Save Quotes</button>
                    </div>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-rfq-modal-btn')?.addEventListener('click', hideRfqModal);
    document.getElementById('cancel-rfq-modal-btn')?.addEventListener('click', hideRfqModal);
}

export function hideRfqModal() {
    const modal = document.getElementById('rfq-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function showAssetHistoryModal(assetRef, assetName, orders = []) {
    const modal = document.getElementById('asset-history-modal');
    if (!modal) return;
    const stats = computeAssetLifetimeStats(orders);
    const sorted = [...(Array.isArray(orders) ? orders : [])].sort((a, b) => {
        const da = a.completionDate || (a.createdAt?.toDate ? a.createdAt.toDate().toISOString() : '');
        const db = b.completionDate || (b.createdAt?.toDate ? b.createdAt.toDate().toISOString() : '');
        return db.localeCompare(da);
    });
    const rowsHtml = sorted.length === 0
        ? `<tr><td colspan="5" class="px-3 py-6 text-center text-gray-500">No historical Work Orders recorded for this asset yet.</td></tr>`
        : sorted.map(o => {
            const dt = o.completionDate || (o.createdAt?.toDate ? o.createdAt.toDate().toLocaleDateString() : '—');
            return `<tr class="hover:bg-gray-50 dark:hover:bg-gray-750/60">
                <td class="px-3 py-2 whitespace-nowrap font-mono text-[11px]">${escapeHtml(getDisplayRequestRef(o))}</td>
                <td class="px-3 py-2 whitespace-nowrap">${escapeHtml(dt)}</td>
                <td class="px-3 py-2">${escapeHtml(o.supplier || 'Unassigned')}${o.workPerformed ? `<div class="text-[10px] text-gray-500 truncate max-w-[200px]">${escapeHtml(o.workPerformed)}</div>` : ''}</td>
                <td class="px-3 py-2 text-right font-bold whitespace-nowrap">${money(getEffectiveRequestCost(o))}</td>
                <td class="px-3 py-2 text-center">${getStatusBadge(o.status)}</td>
            </tr>`;
        }).join('');

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-2xl mx-4 max-h-[90vh] flex flex-col overflow-hidden">
            <div class="p-5 bg-amber-700 text-white flex justify-between items-center">
                <div>
                    <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-history"></i>Asset Maintenance &amp; Cost Ledger</h3>
                    <p class="text-xs text-amber-100 mt-0.5">${escapeHtml(assetName || 'Asset')} ${assetRef ? `(${escapeHtml(assetRef)})` : ''}</p>
                </div>
                <button type="button" id="close-asset-history-modal-btn" class="text-white/80 hover:text-white" aria-label="Close asset history"><i class="fas fa-times text-lg"></i></button>
            </div>
            <div class="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div class="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800">
                        <span class="block text-[10px] uppercase text-gray-500">Lifetime Spend</span>
                        <strong class="text-sm text-amber-900 dark:text-amber-200">${money(stats.totalSpend)}</strong>
                    </div>
                    <div class="p-2.5 rounded-lg bg-gray-50 dark:bg-gray-750 border border-gray-200 dark:border-gray-700">
                        <span class="block text-[10px] uppercase text-gray-500">Work Orders</span>
                        <strong class="text-sm">${stats.totalOrders} (${stats.completedCount} done)</strong>
                    </div>
                    <div class="p-2.5 rounded-lg bg-gray-50 dark:bg-gray-750 border border-gray-200 dark:border-gray-700">
                        <span class="block text-[10px] uppercase text-gray-500">Avg. Cost / WO</span>
                        <strong class="text-sm">${money(stats.avgCost)}</strong>
                    </div>
                    <div class="p-2.5 rounded-lg bg-gray-50 dark:bg-gray-750 border border-gray-200 dark:border-gray-700">
                        <span class="block text-[10px] uppercase text-gray-500">Next Due / Meter</span>
                        <strong class="text-[11px]">${escapeHtml(stats.nextServiceDue || '—')}${stats.latestMileage ? ` • ${escapeHtml(stats.latestMileage)}` : ''}</strong>
                    </div>
                </div>
                <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                    <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                        <thead class="bg-gray-50 dark:bg-gray-750 text-gray-500 uppercase">
                            <tr>
                                <th class="px-3 py-2 text-left">Ref #</th>
                                <th class="px-3 py-2 text-left">Date</th>
                                <th class="px-3 py-2 text-left">Provider / Work</th>
                                <th class="px-3 py-2 text-right">Cost</th>
                                <th class="px-3 py-2 text-center">Status</th>
                            </tr>
                        </thead>
                        <tbody class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">${rowsHtml}</tbody>
                    </table>
                </div>
            </div>
            <div class="p-4 border-t border-gray-200 dark:border-gray-700 flex justify-end">
                <button type="button" id="footer-close-asset-history-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-xs font-semibold hover:bg-gray-100 dark:hover:bg-gray-700">Close</button>
            </div>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-asset-history-modal-btn')?.addEventListener('click', hideAssetHistoryModal);
    document.getElementById('footer-close-asset-history-btn')?.addEventListener('click', hideAssetHistoryModal);
}

export function hideAssetHistoryModal() {
    const modal = document.getElementById('asset-history-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function renderAuditLogsTable(logs = []) {
    const tbody = document.getElementById('audit-logs-table');
    if (!tbody) return;
    if (!Array.isArray(logs) || logs.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="px-3 py-6 text-center text-gray-500">No audit entries found for the selected date range.</td></tr>';
        return;
    }
    tbody.innerHTML = logs.map(log => {
        const dt = log.createdAt?.toDate ? log.createdAt.toDate().toLocaleString() : (log.createdAtIso || '—');
        return `
            <tr class="hover:bg-gray-50 dark:hover:bg-gray-750/60">
                <td class="px-3 py-2 whitespace-nowrap text-[11px] text-gray-600 dark:text-gray-300">${escapeHtml(dt)}</td>
                <td class="px-3 py-2 whitespace-nowrap">
                    <div class="font-semibold text-gray-900 dark:text-gray-100">${escapeHtml(log.actorEmail || 'Unknown')}</div>
                    <div class="text-[10px] text-gray-500">${escapeHtml(log.actorRole || '')}</div>
                </td>
                <td class="px-3 py-2 whitespace-nowrap"><span class="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200 font-mono text-[10px] font-bold">${escapeHtml(log.action || 'EVENT')}</span></td>
                <td class="px-3 py-2 text-gray-700 dark:text-gray-300">${escapeHtml(log.summary || '')}</td>
            </tr>
        `;
    }).join('');
}

// ============================================================================
// Tier 2 (v3.22.0): Expiry/FEFO Banner, RSN Return-to-Store, Waste/Staff-Meal & STV Transfers
// ============================================================================

export function getActiveStoreLocations() {
    const raw = getHotelSettings().storeLocations;
    const list = Array.isArray(raw)
        ? raw.map(s => String(s || '').trim()).filter(Boolean)
        : String(raw || '').split(',').map(s => s.trim()).filter(Boolean);
    return list.length > 0 ? Array.from(new Set(list)) : [...DEFAULT_STORE_LOCATIONS];
}

export function renderExpiringBatchesBanner(inventoryItems = state.inventoryItemsCache || []) {
    const dashEl = document.getElementById('expiring-batches-banner');
    const invEl = document.getElementById('inventory-expiring-banner');
    if (!dashEl && !invEl) return;
    const canSee = hasHotelWideStockVisibility(state.userRole) || hasPermission(state.userRole, 'issue_store_stock');
    if (!canSee) {
        if (dashEl) { dashEl.classList.add('hidden'); dashEl.innerHTML = ''; }
        if (invEl) { invEl.classList.add('hidden'); invEl.innerHTML = ''; }
        return;
    }
    const batches = computeExpiringBatches(inventoryItems, { withinDays: 30 });
    if (batches.length === 0) {
        if (dashEl) { dashEl.classList.add('hidden'); dashEl.innerHTML = ''; }
        if (invEl) { invEl.classList.add('hidden'); invEl.innerHTML = ''; }
        return;
    }
    const expiredCount = batches.filter(b => b.isExpired).length;
    const wrapCls = expiredCount > 0
        ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-300 dark:border-rose-700 text-rose-950 dark:text-rose-100'
        : 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100';
    const chips = batches.slice(0, 6).map(b => `<span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-200 dark:border-amber-700 bg-white/90 dark:bg-gray-800 text-[11px] font-semibold">
        <span>${escapeHtml(b.itemName)} (${b.qty} ${escapeHtml(b.unit)})</span>
        <span class="text-[10px] ${b.isExpired ? 'text-rose-600 font-bold' : 'text-amber-700 dark:text-amber-300'}">${b.isExpired ? `EXPIRED ${Math.abs(b.daysUntilExpiry)}d` : (b.daysUntilExpiry === 0 ? 'EXP TODAY' : `In ${b.daysUntilExpiry}d`)}</span>
    </span>`).join('');
    const html = `<div class="rounded-xl border-2 p-3.5 shadow-sm ${wrapCls}">
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm font-bold">
            <span class="flex items-center gap-2"><i class="fas fa-hourglass-end"></i>FEFO Expiry Alert: ${batches.length} Batch${batches.length === 1 ? '' : 'es'} Expiring Soon${expiredCount > 0 ? ` <span class="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px]">${expiredCount} EXPIRED</span>` : ''}</span>
            <span class="text-[11px] font-normal opacity-80">First-Expired, First-Out (Next 30 days)</span>
        </div>
        <div class="flex flex-wrap gap-1.5 mt-2">${chips}</div>
    </div>`;
    if (dashEl) { dashEl.innerHTML = html; dashEl.classList.remove('hidden'); }
    if (invEl) { invEl.innerHTML = html; invEl.classList.remove('hidden'); }
}

export function showRsnModal(req) {
    const modal = document.getElementById('rsn-modal');
    if (!modal || !req) return;
    const rows = (req.items || []).map((it, idx) => {
        const issued = Number(it.issuedQuantity || 0);
        const alreadyRet = Number(it.returnedToStoreQuantity || 0);
        const maxRet = Math.max(0, roundQty(issued - alreadyRet));
        if (maxRet <= 0.0001) return '';
        return `<tr class="border-b border-gray-150 dark:border-gray-700/60">
            <td class="py-2 px-2 font-medium">${escapeHtml(it.name)}<div class="text-[10px] text-gray-500">Issued: ${issued} ${escapeHtml(it.unit || '')}${alreadyRet > 0 ? ` · Returned: ${alreadyRet}` : ''}</div></td>
            <td class="py-2 px-2 text-center font-bold text-teal-700 dark:text-teal-300">${maxRet}</td>
            <td class="py-2 px-2 text-center"><input type="number" step="any" min="0" max="${maxRet}" value="0" class="rsn-qty-input w-20 p-1.5 text-center border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 font-bold" data-index="${idx}"></td>
        </tr>`;
    }).filter(Boolean).join('');

    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-xl mx-4 max-h-[90vh] flex flex-col overflow-hidden">
            <div class="p-5 bg-teal-700 text-white flex justify-between items-center">
                <div>
                    <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-undo"></i>Return Unused Items to Store (RSN)</h3>
                    <p class="text-xs text-teal-100 mt-0.5">${escapeHtml(getDisplayRequestRef(req))} &bull; ${escapeHtml(req.department || '')} (Credits dept budget)</p>
                </div>
                <button type="button" id="close-rsn-modal-btn" class="text-white/80 hover:text-white"><i class="fas fa-times text-lg"></i></button>
            </div>
            <form id="rsn-form" class="p-5 space-y-3 overflow-y-auto flex-1 text-xs">
                <input type="hidden" id="rsn-request-id" value="${escapeHtml(req.id)}">
                <div class="overflow-x-auto rounded border border-gray-200 dark:border-gray-700">
                    <table class="min-w-full text-xs">
                        <thead class="bg-gray-50 dark:bg-gray-750 uppercase text-gray-500"><tr><th class="py-2 px-2 text-left">Item</th><th class="py-2 px-2 text-center">Returnable</th><th class="py-2 px-2 text-center">Return Qty</th></tr></thead>
                        <tbody>${rows || '<tr><td colspan="3" class="py-4 text-center text-gray-500">No issued items eligible for return.</td></tr>'}</tbody>
                    </table>
                </div>
                <div>
                    <label for="rsn-reason" class="block text-[10px] font-semibold uppercase text-gray-500 mb-0.5">Return Reason *</label>
                    <input type="text" id="rsn-reason" required placeholder="e.g. Unused banquet supplies returned unopened" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">
                </div>
                <div class="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-rsn-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-md font-bold shadow">Record Return (RSN)</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-rsn-modal-btn')?.addEventListener('click', hideRsnModal);
    document.getElementById('cancel-rsn-modal-btn')?.addEventListener('click', hideRsnModal);
}

export function hideRsnModal() {
    const modal = document.getElementById('rsn-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function showWasteModal() {
    const modal = document.getElementById('waste-modal');
    if (!modal) return;
    const itemOpts = (state.inventoryItemsCache || []).map(i => `<option value="${escapeHtml(i.id)}" data-stock="${Number(i.stock || 0)}" data-unit="${escapeHtml(i.unit || 'Each')}">${escapeHtml(i.name)} (${Number(i.stock || 0)} ${escapeHtml(i.unit || '')})</option>`).join('');
    const reasonOpts = WASTE_REASONS.map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');
    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden">
            <div class="p-5 bg-rose-700 text-white flex justify-between items-center">
                <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-trash-alt"></i>Log Spoilage / Waste / Staff Meal</h3>
                <button type="button" id="close-waste-modal-btn" class="text-white/80 hover:text-white"><i class="fas fa-times text-lg"></i></button>
            </div>
            <form id="waste-form" class="p-5 space-y-3 text-xs">
                <div>
                    <label for="waste-item-id" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Inventory Item *</label>
                    <select id="waste-item-id" required class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700"><option value="">-- Select Store Item --</option>${itemOpts}</select>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="waste-quantity" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Write-Off Qty *</label>
                        <input type="number" step="any" min="0.001" id="waste-quantity" required placeholder="0" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-right font-bold">
                    </div>
                    <div>
                        <label for="waste-reason" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Reason Category *</label>
                        <select id="waste-reason" required class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">${reasonOpts}</select>
                    </div>
                </div>
                <div>
                    <label for="waste-department" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Originating Department</label>
                    <select id="waste-department" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">${getActiveDepartments().map(d => `<option value="${escapeHtml(d)}" ${d === (state.userDepartment || 'Store') ? 'selected' : ''}>${escapeHtml(d)}</option>`).join('')}</select>
                </div>
                <div>
                    <label for="waste-notes" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Details / Supervisor Approval Note *</label>
                    <input type="text" id="waste-notes" required placeholder="e.g. Expired batch #B-102 discarded in presence of Chef" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">
                </div>
                <div>
                    <label for="waste-photo-file" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Photo Proof (Optional Cloudinary Upload or https:// URL)</label>
                    <input type="file" id="waste-photo-file" accept="image/jpeg,image/png,image/webp" class="w-full text-[11px] mb-1.5">
                    <input type="url" id="waste-photo-url" placeholder="https://... (optional)" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">
                </div>
                <div class="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-waste-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-md font-bold shadow">Record Write-Off</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-waste-modal-btn')?.addEventListener('click', hideWasteModal);
    document.getElementById('cancel-waste-modal-btn')?.addEventListener('click', hideWasteModal);
}

export function hideWasteModal() {
    const modal = document.getElementById('waste-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function renderWasteSummary(movements = []) {
    const body = document.getElementById('waste-summary-body');
    if (!body) return;
    const sum = computeWasteSummary(movements);
    if (sum.totalCount === 0) {
        body.innerHTML = '<div class="text-gray-500">No waste, spoilage, or staff-meal write-offs recorded in this date range.</div>';
        return;
    }
    const chips = Object.entries(sum.byReason).map(([reason, d]) =>
        `<div class="p-2 rounded bg-white dark:bg-gray-800 border border-rose-200 dark:border-rose-800">
            <div class="font-bold text-rose-800 dark:text-rose-200">${escapeHtml(reason)}</div>
            <div>${d.count} entry(s) &bull; Qty ${d.qty} &bull; <strong>${money(d.value)}</strong></div>
        </div>`
    ).join('');
    body.innerHTML = `<div class="font-bold text-rose-900 dark:text-rose-100 mb-2">Total Write-Offs: ${sum.totalCount} &bull; Value: ${money(sum.totalValue)}</div><div class="grid grid-cols-2 sm:grid-cols-3 gap-2">${chips}</div>`;
}

export function showTransferModal() {
    const modal = document.getElementById('transfer-modal');
    if (!modal) return;
    const locs = getActiveStoreLocations();
    const locOpts = (selIdx) => locs.map((l, i) => `<option value="${escapeHtml(l)}" ${i === selIdx ? 'selected' : ''}>${escapeHtml(l)}</option>`).join('');
    const itemOpts = (state.inventoryItemsCache || []).map(i => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)} (Total: ${Number(i.stock || 0)} ${escapeHtml(i.unit || '')})</option>`).join('');
    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-lg mx-4 overflow-hidden">
            <div class="p-5 bg-cyan-800 text-white flex justify-between items-center">
                <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-exchange-alt"></i>Internal Store Transfer (STV)</h3>
                <button type="button" id="close-transfer-modal-btn" class="text-white/80 hover:text-white"><i class="fas fa-times text-lg"></i></button>
            </div>
            <form id="transfer-form" class="p-5 space-y-3 text-xs">
                <div>
                    <label for="transfer-item-id" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Inventory Item *</label>
                    <select id="transfer-item-id" required class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700"><option value="">-- Select Item --</option>${itemOpts}</select>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="transfer-from-store" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">From Store *</label>
                        <select id="transfer-from-store" required class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">${locOpts(0)}</select>
                    </div>
                    <div>
                        <label for="transfer-to-store" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">To Sub-Store *</label>
                        <select id="transfer-to-store" required class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">${locOpts(Math.min(1, locs.length - 1))}</select>
                    </div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label for="transfer-qty" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Quantity *</label>
                        <input type="number" step="any" min="0.001" id="transfer-qty" required placeholder="0" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-right font-bold">
                    </div>
                    <div>
                        <label for="transfer-recipient" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Received By *</label>
                        <input type="text" id="transfer-recipient" required placeholder="e.g. Sous Chef / Barman" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">
                    </div>
                </div>
                <div>
                    <label for="transfer-notes" class="block font-semibold uppercase text-[10px] text-gray-500 mb-0.5">Transfer Notes</label>
                    <input type="text" id="transfer-notes" placeholder="e.g. Weekend replenishment for Main Bar" class="w-full p-2 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700">
                </div>
                <div class="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                    <button type="button" id="cancel-transfer-modal-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-cyan-700 hover:bg-cyan-800 text-white rounded-md font-bold shadow">Transfer &amp; Print STV</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-transfer-modal-btn')?.addEventListener('click', hideTransferModal);
    document.getElementById('cancel-transfer-modal-btn')?.addEventListener('click', hideTransferModal);
}

export function hideTransferModal() {
    const modal = document.getElementById('transfer-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

export function showTransferHistoryModal(transfers = []) {
    const modal = document.getElementById('transfer-history-modal');
    if (!modal) return;
    const rows = (Array.isArray(transfers) ? transfers : []).map(t => `<tr class="hover:bg-gray-50 dark:hover:bg-gray-750/60">
        <td class="px-3 py-2 font-mono text-[11px] font-bold">${escapeHtml(t.stvNo || t.id?.slice(0, 8) || 'STV')}</td>
        <td class="px-3 py-2 whitespace-nowrap">${escapeHtml(t.date || '')}</td>
        <td class="px-3 py-2 font-semibold">${escapeHtml(t.itemName || '')} (${Number(t.quantity || 0)} ${escapeHtml(t.unit || '')})</td>
        <td class="px-3 py-2 whitespace-nowrap">${escapeHtml(t.fromStore || '')} &rarr; <strong>${escapeHtml(t.toStore || '')}</strong></td>
        <td class="px-3 py-2 text-right"><button type="button" class="download-stv-pdf-btn px-2 py-1 bg-cyan-700 text-white rounded text-[10px] font-bold" data-id="${escapeHtml(t.id)}"><i class="fas fa-file-pdf mr-1"></i>STV</button></td>
    </tr>`).join('');
    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-2xl mx-4 max-h-[85vh] flex flex-col overflow-hidden">
            <div class="p-5 bg-cyan-800 text-white flex justify-between items-center">
                <h3 class="text-lg font-bold flex items-center gap-2"><i class="fas fa-list-ul"></i>Store Transfer Voucher (STV) Log</h3>
                <button type="button" id="close-transfer-history-modal-btn" class="text-white/80 hover:text-white"><i class="fas fa-times text-lg"></i></button>
            </div>
            <div class="p-5 overflow-y-auto flex-1">
                <div class="overflow-x-auto rounded border border-gray-200 dark:border-gray-700">
                    <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700 text-xs">
                        <thead class="bg-gray-50 dark:bg-gray-750 text-gray-500 uppercase"><tr><th class="px-3 py-2 text-left">STV #</th><th class="px-3 py-2 text-left">Date</th><th class="px-3 py-2 text-left">Item</th><th class="px-3 py-2 text-left">Route</th><th class="px-3 py-2 text-right">PDF</th></tr></thead>
                        <tbody class="divide-y divide-gray-200 dark:divide-gray-700">${rows || '<tr><td colspan="5" class="py-6 text-center text-gray-500">No store transfers recorded yet.</td></tr>'}</tbody>
                    </table>
                </div>
            </div>
            <div class="p-4 border-t border-gray-200 dark:border-gray-700 flex justify-end">
                <button type="button" id="footer-close-transfer-history-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md text-xs font-semibold">Close</button>
            </div>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-transfer-history-modal-btn')?.addEventListener('click', hideTransferHistoryModal);
    document.getElementById('footer-close-transfer-history-btn')?.addEventListener('click', hideTransferHistoryModal);
}

export function hideTransferHistoryModal() {
    const modal = document.getElementById('transfer-history-modal');
    if (!modal) return;
    modal.classList.add('opacity-0', 'invisible');
    setTimeout(() => modal.classList.add('hidden'), 300);
}

// ============================================================================
// Tier 3 (v3.23.0): Bilingual UI Dictionary Toggle (EN | አማ)
// ============================================================================

export function applyLanguagePreference(lang = 'en') {
    const clean = lang === 'am' ? 'am' : 'en';
    state.uiLang = clean;
    try { localStorage.setItem('hotelPoLang', clean); } catch (_) { /* ignore */ }
    document.querySelectorAll('.nav-link[data-section]').forEach(btn => {
        const key = btn.dataset.section;
        const lbl = btn.querySelector('.nav-label');
        if (lbl && key) lbl.textContent = t(key, clean);
        btn.title = t(key, clean);
    });
    const logoutBtn = document.getElementById('profile-logout-btn');
    if (logoutBtn) logoutBtn.innerHTML = `<i class="fas fa-sign-out-alt mr-2"></i> ${escapeHtml(t('logout', clean))}`;
    const langBtn = document.getElementById('lang-toggle-btn');
    if (langBtn) langBtn.textContent = clean === 'am' ? 'አማ | EN' : 'EN | አማ';
    const activeNav = document.querySelector('.nav-link.active[data-section]');
    const pageTitle = document.getElementById('page-title');
    if (pageTitle && activeNav?.dataset.section) pageTitle.textContent = t(activeNav.dataset.section, clean);
    syncDashboardPeriodBar();
}



