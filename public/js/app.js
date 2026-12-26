/**
 * Application entry point — initialization and event listener wiring.
 * All event handlers are registered here using event delegation where appropriate.
 */

import state, { rebuildMergedRequestsCache } from './state.js?v=3.24.0';
import { doc, getDoc } from './firebase.js?v=3.24.0';
import { DEPARTMENTS, debounce, isRequiredByDateValid, getPresetDateRangeIso } from './config.js?v=3.24.0';
import {
    loadTheme, showSection, showNotification, toggleTheme,
    addRequestItemRow, updateTotalCost, updateItemSubtotal,
    populateItemNameDatalist, showItemModal, hideItemModal, hideConfirmModal,
    hideRequestDetailsModal, showRequestDetailsModal,
    hideRecordPaymentModal, hideReturnVendorModal, hideAttachmentsModal,
    showLowStockModal, hideLowStockModal,
    showUserModal, hideUserModal, renderUsersTable,
    renderDashboard, renderDashboardCharts, updateStats, renderInventory, renderMyRequests,
    applyReportFilters, renderStockMovements, renderReconciliationContent,
    renderVendorsTable, showVendorModal, hideVendorModal, showStocktakeModal, hideStocktakeModal,
    showIssueModal, hideIssueModal,
    showReceiveModal, hideReceiveModal,
    showIssueRequisitionModal, hideIssueRequisitionModal,
    showOrderPOModal, hideOrderPOModal,
    showReceiveGoodsModal, hideReceiveGoodsModal,
    showCompleteServiceModal, hideCompleteServiceModal,
    showStockLogModal, hideStockLogModal,
    showStockReconciliationModal, hideStockReconciliationModal,
    refreshDepartmentSelects, renderDepartmentsList, renderPermissionsMatrix, syncReqTypeUI, syncReqDateMin,
    syncRowPriceLock, handleItemRowNameChange, handleItemRowUnitChange, handleItemPriceUnknownToggle,
    validateRequestRowStock,
    renderNotificationBell, updateSidebarBadges, toggleNotificationDropdown,
    openSidebarDrawer, closeSidebarDrawer, setSidebarCollapsed,
    renderStoreOperations, duplicateRequestToForm,
    refreshReqServiceCatalogDropdown, renderServiceCatalogTable, showServiceItemModal, hideServiceItemModal, applyServiceCatalogItemToForm,
    showRfqModal, hideRfqModal, hideAssetHistoryModal,
    showRsnModal, hideRsnModal, showWasteModal, hideWasteModal, showTransferModal, hideTransferModal, hideTransferHistoryModal,
    applyLanguagePreference
} from './ui.js?v=3.24.0';
import {
    handleLogin, handleForgotPassword, handleLogout, handleCreateUser,
    handleEditUser, handleSaveUserEdit, handleResetUserPassword, handleDeleteUser,
    handleRequestFormSubmit, updateRequestStatus, handleCancelPendingRequest, markRequestAsReceived, handleQtyConsentDecision,
    handleItemFormSubmit, deleteInventoryItem, handleIssueStock, handleReceiveStock,
    handleMarkAsOrdered, handleIssueRequisitionSubmit, handleReceiveGoodsSubmit, handleCompleteServiceSubmit,
    handleSetBudget, handleSyncBudgetYearSpend, handleApplyBudgetCarryover, downloadReportPdf, downloadReportCsv,
    downloadRequestVoucherPdf, downloadSrvPdf, downloadSivPdf, downloadPrPdf, downloadPoPdf, downloadGrnPdf, downloadWoPdf, downloadJccPdf, downloadRtvPdf, downloadRfqPdf,
    handleRecordPaymentSubmit, handleReturnToVendorSubmit, handleAddAttachmentSubmit, handleQuickOrderLowStock, handleGenerateReplenishmentPO,
    handleAddDepartment, handleDeleteDepartment, handleSaveRolePermissions, handleResetRolePermissions,
    handleAddRole, handleRemoveRole, handleReplaceUserWithDepartments, handleMigrateUserStaffToDepartments,
    handleSaveHotelSettings, handleHotelLogoFileSelect, handleClearHotelLogo, handleSaveAttachmentsConfig, handleSaveEmailConfig, handleToggleArchiveRequest, handleBulkArchiveRequests,
    handleMarkAllNotificationsRead, handleNotificationClick,
    handleBaselineOpeningStock,
    loadMoreRequests, loadMoreStockMovements,
    loadMyRequestsByDateRange, loadReportsByDateRange, loadDashboardByDateRange, loadStockMovementsByDateRange,
    handleSaveBackupConfig, handleDownloadBackup, handleUploadCloudinaryBackup,
    handleInspectLocalBackupFile, handleLoadCloudinaryBackup,
    handleExecuteRestore, handleCancelRestore,
    handleSaveVendor, handleEditVendor, handleDeleteVendor,
    handleAddServiceCategory, showRenameServiceCategoryModal, handleRenameServiceCategorySubmit, handleDeleteServiceCategory,
    handleSaveServiceItem, handleDeleteServiceItem,
    handleSaveRfqQuotes, handleOpenAssetHistory, handleLoadAuditLogs,
    handleReturnToStoreSubmit, downloadRsnPdf, handleWasteLogSubmit, handleLoadWasteReport,
    handleStoreTransferSubmit, handleLoadTransferHistory, downloadStvPdf,
    downloadShelfLabelsPdf,
    downloadStocktakeSheetPdf, handlePostStocktakeAdjustments
} from './actions.js?v=3.24.0';
import { initializeFirebase } from './auth.js?v=3.24.0';

// ============================================================================
// DOM Content Loaded — Wire everything up
// ============================================================================

document.addEventListener('DOMContentLoaded', () => {
    loadTheme();
    try { applyLanguagePreference(localStorage.getItem('hotelPoLang') || 'en'); } catch (_) { applyLanguagePreference('en'); }
    initializeFirebase();
    showSection('dashboard');
    addRequestItemRow();
    syncReqDateMin();

    // QR deep-link handled automatically by auth.js once signed in (opens verified voucher or shelf SKU)

    // Lock background scroll whenever any pop-out modal is open (eliminates mobile scroll chaining & wiggle)
    const modalEls = Array.from(document.querySelectorAll('.modal'));
    if (modalEls.length > 0 && typeof MutationObserver === 'function') {
        const syncBodyModalLock = () => {
            const anyOpen = modalEls.some(m => !m.classList.contains('hidden'));
            document.body.classList.toggle('modal-open', anyOpen);
        };
        const modalObserver = new MutationObserver(syncBodyModalLock);
        modalEls.forEach(m => modalObserver.observe(m, { attributes: true, attributeFilter: ['class'] }));
        syncBodyModalLock();
    }

    const langToggleBtn = document.getElementById('lang-toggle-btn');
    if (langToggleBtn) {
        langToggleBtn.addEventListener('click', () => {
            applyLanguagePreference((state.uiLang || 'en') === 'am' ? 'en' : 'am');
        });
    }

    // Populate department selects across the app
    refreshDepartmentSelects();

    // Restore desktop sidebar collapse preference & handle Escape key for drawer
    try {
        if (localStorage.getItem('hotelPoSidebarCollapsed') === '1') {
            setSidebarCollapsed(true);
        }
    } catch (_) { /* ignore storage errors */ }

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const sidebar = document.getElementById('app-sidebar') || document.querySelector('.sidebar');
        if (sidebar && sidebar.classList.contains('open')) {
            closeSidebarDrawer({ restoreFocus: true });
        }
    });

    // --- Form Submissions ---
    document.getElementById('login-form').addEventListener('submit', handleLogin);
    const forgotPwdBtn = document.getElementById('forgot-password-btn');
    if (forgotPwdBtn) forgotPwdBtn.addEventListener('click', handleForgotPassword);
    document.getElementById('create-user-form').addEventListener('submit', handleCreateUser);
    document.getElementById('purchase-request-form').addEventListener('submit', handleRequestFormSubmit);
    document.getElementById('set-budget-btn').addEventListener('click', handleSetBudget);
    const syncBudgetBtn = document.getElementById('sync-budget-spend-btn');
    if (syncBudgetBtn) syncBudgetBtn.addEventListener('click', handleSyncBudgetYearSpend);
    const applyCarryoverBtn = document.getElementById('apply-budget-carryover-btn');
    if (applyCarryoverBtn) applyCarryoverBtn.addEventListener('click', handleApplyBudgetCarryover);

    // Hotel Settings & Role Permissions Forms
    const hotelBrandingForm = document.getElementById('hotel-branding-form');
    if (hotelBrandingForm) hotelBrandingForm.addEventListener('submit', handleSaveHotelSettings);
    const hotelLogoFile = document.getElementById('setting-hotel-logo-file');
    if (hotelLogoFile) hotelLogoFile.addEventListener('change', handleHotelLogoFileSelect);
    const clearLogoBtn = document.getElementById('clear-hotel-logo-btn');
    if (clearLogoBtn) clearLogoBtn.addEventListener('click', handleClearHotelLogo);
    const attachCfgForm = document.getElementById('attachments-config-form');
    if (attachCfgForm) attachCfgForm.addEventListener('submit', handleSaveAttachmentsConfig);
    const emailCfgForm = document.getElementById('email-config-form');
    if (emailCfgForm) emailCfgForm.addEventListener('submit', handleSaveEmailConfig);
    const archiveOldBtn = document.getElementById('archive-old-requests-btn');
    if (archiveOldBtn) archiveOldBtn.addEventListener('click', handleBulkArchiveRequests);
    const archiveCutoffEl = document.getElementById('archive-cutoff-date');
    if (archiveCutoffEl && !archiveCutoffEl.value) {
        const d90 = new Date();
        d90.setDate(d90.getDate() - 90);
        archiveCutoffEl.value = `${d90.getFullYear()}-${String(d90.getMonth() + 1).padStart(2, '0')}-${String(d90.getDate()).padStart(2, '0')}`;
    }
    const loadAuditBtn = document.getElementById('load-audit-logs-btn');
    if (loadAuditBtn) loadAuditBtn.addEventListener('click', handleLoadAuditLogs);
    const auditFromEl = document.getElementById('audit-from-date');
    const auditToEl = document.getElementById('audit-to-date');
    if (auditFromEl && !auditFromEl.value) {
        const d30 = new Date();
        d30.setDate(d30.getDate() - 30);
        auditFromEl.value = `${d30.getFullYear()}-${String(d30.getMonth() + 1).padStart(2, '0')}-${String(d30.getDate()).padStart(2, '0')}`;
    }
    if (auditToEl && !auditToEl.value) {
        const now = new Date();
        auditToEl.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }

    const addDeptForm = document.getElementById('add-dept-form');
    if (addDeptForm) addDeptForm.addEventListener('submit', handleAddDepartment);

    // Service Categories & Catalog Controls (Flow C CRUD)
    const addSvcCatForm = document.getElementById('add-service-category-form');
    if (addSvcCatForm) addSvcCatForm.addEventListener('submit', handleAddServiceCategory);
    const showAddSvcItemBtn = document.getElementById('show-add-service-item-btn');
    if (showAddSvcItemBtn) showAddSvcItemBtn.addEventListener('click', () => showServiceItemModal(null));
    const openSvcCatalogBtn = document.getElementById('open-services-catalog-btn');
    if (openSvcCatalogBtn) openSvcCatalogBtn.addEventListener('click', () => showSection('services'));
    const svcCatSearch = document.getElementById('service-catalog-search');
    if (svcCatSearch) svcCatSearch.addEventListener('input', debounce(() => renderServiceCatalogTable(state.serviceCatalogCache), 150));
    const svcCatFilter = document.getElementById('service-catalog-category-filter');
    if (svcCatFilter) svcCatFilter.addEventListener('change', () => renderServiceCatalogTable(state.serviceCatalogCache));
    const reqSvcCatSel = document.getElementById('req-service-category');
    if (reqSvcCatSel) reqSvcCatSel.addEventListener('change', refreshReqServiceCatalogDropdown);
    const reqSvcCatalogSel = document.getElementById('req-service-catalog-select');
    if (reqSvcCatalogSel) {
        reqSvcCatalogSel.addEventListener('change', () => {
            const item = (state.serviceCatalogCache || []).find(i => i.id === reqSvcCatalogSel.value);
            if (item) applyServiceCatalogItemToForm(item, { switchSection: false });
        });
    }

    const permissionsForm = document.getElementById('permissions-matrix-form');
    if (permissionsForm) permissionsForm.addEventListener('submit', handleSaveRolePermissions);

    const resetPermsBtn = document.getElementById('reset-default-permissions-btn');
    if (resetPermsBtn) resetPermsBtn.addEventListener('click', handleResetRolePermissions);

    const addRoleForm = document.getElementById('add-role-form');
    if (addRoleForm) addRoleForm.addEventListener('submit', handleAddRole);

    const replaceUserDeptsBtn = document.getElementById('replace-user-with-depts-btn');
    if (replaceUserDeptsBtn) replaceUserDeptsBtn.addEventListener('click', handleReplaceUserWithDepartments);

    const migrateUserStaffBtn = document.getElementById('migrate-user-staff-btn');
    if (migrateUserStaffBtn) migrateUserStaffBtn.addEventListener('click', handleMigrateUserStaffToDepartments);

    // Modal form submits (dynamic — handled via event delegation)
    document.addEventListener('submit', (e) => {
        if (e.target.id === 'item-form') {
            handleItemFormSubmit(e);
        } else if (e.target.id === 'edit-user-form') {
            handleSaveUserEdit(e);
        } else if (e.target.id === 'issue-stock-form') {
            handleIssueStock(e);
        } else if (e.target.id === 'receive-stock-form') {
            handleReceiveStock(e);
        } else if (e.target.id === 'issue-requisition-form') {
            handleIssueRequisitionSubmit(e);
        } else if (e.target.id === 'order-po-form') {
            handleMarkAsOrdered(e);
        } else if (e.target.id === 'receive-goods-form') {
            handleReceiveGoodsSubmit(e);
        } else if (e.target.id === 'complete-service-form') {
            handleCompleteServiceSubmit(e);
        } else if (e.target.id === 'service-item-form') {
            handleSaveServiceItem(e);
        } else if (e.target.id === 'rename-service-category-form') {
            handleRenameServiceCategorySubmit(e);
        } else if (e.target.id === 'vendor-form') {
            handleSaveVendor(e);
        } else if (e.target.id === 'record-payment-form') {
            handleRecordPaymentSubmit(e);
        } else if (e.target.id === 'rtv-form') {
            handleReturnToVendorSubmit(e);
        } else if (e.target.id === 'attachment-form') {
            handleAddAttachmentSubmit(e);
        } else if (e.target.id === 'rfq-form') {
            handleSaveRfqQuotes(e);
        } else if (e.target.id === 'rsn-form') {
            handleReturnToStoreSubmit(e);
        } else if (e.target.id === 'waste-form') {
            handleWasteLogSubmit(e);
        } else if (e.target.id === 'transfer-form') {
            handleStoreTransferSubmit(e);
        }
    });

    // --- Profile Menu ---
    const profileMenuButton = document.getElementById('profile-menu-button');
    const profileMenu = document.getElementById('profile-menu');

    profileMenuButton.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = profileMenu.classList.contains('hidden');
        if (isHidden) {
            profileMenu.classList.remove('hidden');
            setTimeout(() => { profileMenu.classList.remove('opacity-0', 'scale-95'); }, 10);
        } else {
            profileMenu.classList.add('opacity-0', 'scale-95');
            setTimeout(() => { profileMenu.classList.add('hidden'); }, 200);
        }
    });

    document.getElementById('profile-logout-btn').addEventListener('click', handleLogout);

    // --- Notification Bell & Dropdown ---
    const bellBtn = document.getElementById('notification-bell-btn');
    if (bellBtn) {
        bellBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleNotificationDropdown();
        });
    }

    const markAllReadBtn = document.getElementById('mark-all-read-btn');
    if (markAllReadBtn) {
        markAllReadBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            handleMarkAllNotificationsRead();
        });
    }

    document.addEventListener('click', (e) => {
        if (!profileMenu.classList.contains('hidden') && !profileMenuButton.contains(e.target) && !profileMenu.contains(e.target)) {
            profileMenu.classList.add('opacity-0', 'scale-95');
            setTimeout(() => { profileMenu.classList.add('hidden'); }, 200);
        }
        const notifDropdown = document.getElementById('notification-dropdown');
        const notifBell = document.getElementById('notification-bell-btn');
        if (notifDropdown && !notifDropdown.classList.contains('hidden')) {
            if (!notifDropdown.contains(e.target) && !notifBell?.contains(e.target)) {
                toggleNotificationDropdown(false);
            }
        }
    });

    // --- Report Controls (Date-Range Gated for Spark Plan Quota) ---
    document.getElementById('apply-report-filters-btn').addEventListener('click', () => {
        const fromDate = document.getElementById('from-date-filter')?.value || '';
        const toDate = document.getElementById('to-date-filter')?.value || '';
        if (!state.reportsRangeLoaded || state.reportsRangeFrom !== fromDate || state.reportsRangeTo !== toDate) {
            loadReportsByDateRange(fromDate, toDate);
        } else {
            state.reportsUiPage = 1;
            applyReportFilters();
        }
    });
    const resetReportBtn = document.getElementById('reset-report-filters-btn');
    if (resetReportBtn) {
        resetReportBtn.addEventListener('click', () => {
            ['from-date-filter', 'to-date-filter', 'status-filter', 'report-payment-filter', 'user-filter', 'report-flow-filter', 'report-department-filter', 'report-vendor-filter', 'report-search-filter'].forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });
            state.reportsRangeCache = [];
            state.reportsRangeLoaded = false;
            state.reportsRangeFrom = '';
            state.reportsRangeTo = '';
            state.reportsRangeCapped = false;
            state.reportsUiPage = 1;
            state.allRequestsCache = rebuildMergedRequestsCache(state);
            applyReportFilters();
        });
    }
    ['status-filter', 'report-payment-filter', 'user-filter', 'report-flow-filter', 'report-department-filter', 'report-vendor-filter'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('change', () => {
            if (!state.reportsRangeLoaded) return;
            state.reportsUiPage = 1;
            applyReportFilters();
        });
    });
    const reportSearchEl = document.getElementById('report-search-filter');
    if (reportSearchEl) {
        reportSearchEl.addEventListener('input', () => {
            clearTimeout(reportSearchEl._debounceTimer);
            reportSearchEl._debounceTimer = setTimeout(() => {
                if (!state.reportsRangeLoaded) return;
                state.reportsUiPage = 1;
                applyReportFilters();
            }, 180);
        });
    }
    document.getElementById('download-pdf-btn').addEventListener('click', downloadReportPdf);

    // --- My Requests / Purchases Date Range Controls (Spark Plan Quota) ---
    const loadMyReqRangeBtn = document.getElementById('load-my-requests-range-btn');
    if (loadMyReqRangeBtn) {
        loadMyReqRangeBtn.addEventListener('click', () => {
            const fromDate = document.getElementById('my-requests-from-date')?.value || '';
            const toDate = document.getElementById('my-requests-to-date')?.value || '';
            loadMyRequestsByDateRange(fromDate, toDate);
        });
    }
    const resetMyReqRangeBtn = document.getElementById('reset-my-requests-range-btn');
    if (resetMyReqRangeBtn) {
        resetMyReqRangeBtn.addEventListener('click', () => {
            const fEl = document.getElementById('my-requests-from-date');
            const tEl = document.getElementById('my-requests-to-date');
            const sEl = document.getElementById('my-requests-search');
            const pEl = document.getElementById('my-requests-payment-filter');
            if (fEl) fEl.value = '';
            if (tEl) tEl.value = '';
            if (sEl) sEl.value = '';
            if (pEl) pEl.value = '';
            state.myRequestsRangeCache = [];
            state.myRequestsRangeLoaded = false;
            state.myRequestsRangeFrom = '';
            state.myRequestsRangeTo = '';
            state.myRequestsRangeCapped = false;
            state.myRequestsUiPage = 1;
            state.allRequestsCache = rebuildMergedRequestsCache(state);
            renderMyRequests(null, '');
        });
    }

    // --- Admin Backup & Cloudinary Controls ---
    const saveBackupCfgBtn = document.getElementById('save-backup-config-btn');
    if (saveBackupCfgBtn) saveBackupCfgBtn.addEventListener('click', handleSaveBackupConfig);
    const dlEncBtn = document.getElementById('backup-download-encrypted-btn');
    if (dlEncBtn) dlEncBtn.addEventListener('click', () => handleDownloadBackup({ encrypted: true }));
    const dlPlainBtn = document.getElementById('backup-download-plain-btn');
    if (dlPlainBtn) dlPlainBtn.addEventListener('click', () => handleDownloadBackup({ encrypted: false }));
    const uploadCloudBtn = document.getElementById('backup-upload-cloudinary-btn');
    if (uploadCloudBtn) uploadCloudBtn.addEventListener('click', handleUploadCloudinaryBackup);
    const inspectBackupBtn = document.getElementById('restore-preview-file-btn');
    if (inspectBackupBtn) inspectBackupBtn.addEventListener('click', handleInspectLocalBackupFile);

    // Stock log & reconciliation triggers are handled via document.body delegation below

    // CSV download
    const csvBtn = document.getElementById('download-csv-btn');
    if (csvBtn) csvBtn.addEventListener('click', downloadReportCsv);

    // Low-stock quick order
    const quickOrderBtn = document.getElementById('quick-order-low-stock-btn');
    if (quickOrderBtn) quickOrderBtn.addEventListener('click', handleQuickOrderLowStock);

    // --- Theme Toggle ---
    document.getElementById('theme-toggle').addEventListener('click', toggleTheme);

    // --- Dashboard Stat Cards (filter on click) ---
    document.querySelectorAll('.dashboard-stat-card').forEach(card => {
        card.addEventListener('click', (e) => {
            const status = e.currentTarget.dataset.filterStatus;
            renderDashboard(state.allRequestsCache, status);
        });
    });

    document.getElementById('clear-dashboard-filter-btn').addEventListener('click', () => {
        renderDashboard(state.allRequestsCache);
    });

    // --- Dashboard Monthly / Bounded Date Range Toggle & Department Low Stock Modal ---
    document.querySelectorAll('.dashboard-scope-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.dashboardPeriod = btn.dataset.scope === 'range' ? 'range' : 'month';
            if (state.dashboardPeriod === 'range' && !state.dashboardRangeLoaded) {
                const preset = getPresetDateRangeIso('month');
                const fEl = document.getElementById('dashboard-from-date');
                const tEl = document.getElementById('dashboard-to-date');
                if (fEl && !fEl.value) fEl.value = preset.fromDate;
                if (tEl && !tEl.value) tEl.value = preset.toDate;
            }
            renderDashboard(state.allRequestsCache);
            updateStats(state.allRequestsCache, state.inventoryItemsCache);
            renderDashboardCharts(state.allRequestsCache);
        });
    });
    const dashLoadRangeBtn = document.getElementById('dashboard-load-range-btn');
    if (dashLoadRangeBtn) {
        dashLoadRangeBtn.addEventListener('click', () => {
            const fromDate = document.getElementById('dashboard-from-date')?.value || '';
            const toDate = document.getElementById('dashboard-to-date')?.value || '';
            loadDashboardByDateRange(fromDate, toDate);
        });
    }

    const lowStockStatCard = document.getElementById('low-stock-stat-card');
    if (lowStockStatCard) {
        lowStockStatCard.addEventListener('click', () => showLowStockModal());
    }

    // --- Department Override Controls (Admin / GM) ---
    const overrideCheck = document.getElementById('req-dept-override-check');
    const overrideSelect = document.getElementById('req-department-override');
    const selectWrapper = document.getElementById('req-dept-select-wrapper');
    const reqDeptHidden = document.getElementById('req-department');
    const reqDeptDisplay = document.getElementById('req-dept-display');

    if (overrideCheck && overrideSelect) {
        overrideCheck.addEventListener('change', () => {
            if (overrideCheck.checked) {
                if (selectWrapper) selectWrapper.classList.remove('hidden');
                if (reqDeptHidden) reqDeptHidden.value = overrideSelect.value;
                if (reqDeptDisplay) reqDeptDisplay.textContent = overrideSelect.value + ' (Overridden)';
            } else {
                if (selectWrapper) selectWrapper.classList.add('hidden');
                const defaultDept = state.userDepartment || 'Other';
                if (reqDeptHidden) reqDeptHidden.value = defaultDept;
                if (reqDeptDisplay) reqDeptDisplay.textContent = defaultDept;
            }
            syncReqTypeUI();
        });

        overrideSelect.addEventListener('change', () => {
            if (overrideCheck.checked) {
                if (reqDeptHidden) reqDeptHidden.value = overrideSelect.value;
                if (reqDeptDisplay) reqDeptDisplay.textContent = overrideSelect.value + ' (Overridden)';
                syncReqTypeUI();
            }
        });
    }

    // --- Order / Request Type Radio Selector & VAT/Tax/Discount Calculation ---
    document.querySelectorAll('input[name="req-type"]').forEach(radio => {
        radio.addEventListener('change', () => {
            const addVatCb = document.getElementById('req-add-vat-checkbox');
            const taxInp = document.getElementById('req-tax-rate');
            const defaultVat = Number(state.hotelSettings?.defaultTaxRate) > 0 ? Number(state.hotelSettings.defaultTaxRate) : 15;
            if (addVatCb) addVatCb.checked = false;
            if (radio.value === 'Requisition') {
                if (taxInp) taxInp.value = 0;
            } else {
                if (taxInp) taxInp.value = defaultVat;
            }
            syncReqTypeUI(radio.value);
            // Immediately re-validate stock hints across all existing item rows
            document.querySelectorAll('#items-container .item-row').forEach(row => {
                handleItemRowNameChange(row);
            });
        });
    });

    const reqAddVatCb = document.getElementById('req-add-vat-checkbox');
    if (reqAddVatCb) {
        reqAddVatCb.addEventListener('change', () => {
            const taxInp = document.getElementById('req-tax-rate');
            const defaultVat = Number(state.hotelSettings?.defaultTaxRate) > 0 ? Number(state.hotelSettings.defaultTaxRate) : 15;
            if (reqAddVatCb.checked && taxInp && (!taxInp.value || Number(taxInp.value) === 0)) {
                taxInp.value = defaultVat;
            }
            updateTotalCost();
        });
    }
    const reqForDeptUseCb = document.getElementById('req-for-dept-use');
    if (reqForDeptUseCb) reqForDeptUseCb.addEventListener('change', updateTotalCost);
    const reqTaxRateInput = document.getElementById('req-tax-rate');
    if (reqTaxRateInput) reqTaxRateInput.addEventListener('input', updateTotalCost);
    const reqDiscountInput = document.getElementById('req-discount');
    if (reqDiscountInput) reqDiscountInput.addEventListener('input', updateTotalCost);

    const reqDateInput = document.getElementById('req-date');
    if (reqDateInput) {
        reqDateInput.addEventListener('change', () => {
            const rawVal = reqDateInput.value;
            syncReqDateMin();
            if (rawVal && !isRequiredByDateValid(rawVal)) {
                showNotification("Required By Date cannot be a previous date. Please select today or a future date.", true);
            }
        });
    }

    // --- Vendors Search & Add Modal ---
    const vendorsSearch = document.getElementById('vendors-search');
    if (vendorsSearch) {
        vendorsSearch.addEventListener('input', debounce((e) => {
            state.vendorsUiPage = 1;
            renderVendorsTable(state.vendorsCache, e.target.value);
        }, 150));
    }
    const addVendorBtn = document.getElementById('show-add-vendor-modal-btn');
    if (addVendorBtn) addVendorBtn.addEventListener('click', () => showVendorModal());

    // --- Search (debounced live search to prevent mobile frame drops) ---
    document.getElementById('my-requests-search').addEventListener('input', debounce((e) => {
        state.myRequestsUiPage = 1;
        renderMyRequests(state.allRequestsCache, e.target.value);
    }, 150));
    const myReqPayFilter = document.getElementById('my-requests-payment-filter');
    if (myReqPayFilter) {
        myReqPayFilter.addEventListener('change', () => {
            state.myRequestsUiPage = 1;
            renderMyRequests(state.allRequestsCache, document.getElementById('my-requests-search')?.value || '');
        });
    }
    const myReqArchived = document.getElementById('my-requests-show-archived');
    if (myReqArchived) {
        myReqArchived.addEventListener('change', () => {
            state.myRequestsUiPage = 1;
            renderMyRequests(state.allRequestsCache, document.getElementById('my-requests-search')?.value || '');
        });
    }
    const reportArchived = document.getElementById('report-show-archived');
    if (reportArchived) {
        reportArchived.addEventListener('change', () => {
            if (!state.reportsRangeLoaded) return;
            state.reportsUiPage = 1;
            applyReportFilters();
        });
    }

    document.getElementById('inventory-search').addEventListener('input', debounce((e) => {
        state.inventoryUiPage = 1;
        renderInventory(state.inventoryItemsCache, e.target.value);
    }, 150));

    const usersSearch = document.getElementById('users-search');
    if (usersSearch) {
        usersSearch.addEventListener('input', debounce((e) => {
            renderUsersTable(state.allUsersCache, e.target.value);
        }, 150));
    }
    const showDeletedToggle = document.getElementById('show-deleted-users-toggle');
    if (showDeletedToggle) {
        showDeletedToggle.addEventListener('change', () => {
            renderUsersTable(state.allUsersCache, usersSearch?.value || '');
        });
    }

    // --- Inventory Table Sorting ---
    document.getElementById('inventory-table-element').addEventListener('click', (e) => {
        const header = e.target.closest('th[data-sort]');
        if (header) {
            const column = header.dataset.sort;
            if (state.inventorySortColumn === column) {
                state.inventorySortDirection = state.inventorySortDirection === 'asc' ? 'desc' : 'asc';
            } else {
                state.inventorySortColumn = column;
                state.inventorySortDirection = 'asc';
            }
            state.inventoryUiPage = 1;
            renderInventory(state.inventoryItemsCache, document.getElementById('inventory-search').value);
        }
    });

    // --- Item Cost Calculation & Dynamic Unit Scaling (event delegation) ---
    const itemsContainer = document.getElementById('items-container');
    if (itemsContainer) {
        itemsContainer.addEventListener('input', e => {
            const itemNameInput = e.target.closest('.item-name');
            if (itemNameInput) {
                const row = itemNameInput.closest('.item-row');
                handleItemRowNameChange(row);
                return;
            }

            const itemPriceInput = e.target.closest('.item-price');
            if (itemPriceInput) {
                const row = itemPriceInput.closest('.item-row');
                const reqRadio = document.getElementById('req-type-requisition');
                if (itemPriceInput.readOnly || (reqRadio && reqRadio.checked)) {
                    syncRowPriceLock(row);
                    updateItemSubtotal(row);
                    return;
                }
                const customPrice = parseFloat(itemPriceInput.value) || 0;
                const factor = parseFloat(row.dataset.conversionFactor) || 1;
                // Keep basePrice synchronized with manual custom pricing
                row.dataset.basePrice = factor > 0 ? (customPrice / factor) : customPrice;
                updateItemSubtotal(row);
                return;
            }

            const itemQuantityInput = e.target.closest('.item-quantity');
            if (itemQuantityInput) {
                const row = itemQuantityInput.closest('.item-row');
                document.querySelectorAll('#items-container .item-row').forEach(r => validateRequestRowStock(r));
                updateItemSubtotal(row);
                return;
            }

            const customUnitInp = e.target.closest('.item-unit-custom');
            if (customUnitInp) {
                const row = customUnitInp.closest('.item-row');
                handleItemRowUnitChange(row);
                return;
            }
        });

        itemsContainer.addEventListener('change', e => {
            const itemNameInput = e.target.closest('.item-name');
            if (itemNameInput) {
                const row = itemNameInput.closest('.item-row');
                handleItemRowNameChange(row);
                return;
            }

            const unitSelect = e.target.closest('.item-unit');
            if (unitSelect) {
                const row = unitSelect.closest('.item-row');
                handleItemRowUnitChange(row);
                return;
            }

            const unknownCb = e.target.closest('.item-price-unknown');
            if (unknownCb) {
                const row = unknownCb.closest('.item-row');
                handleItemPriceUnknownToggle(row, unknownCb.checked);
                return;
            }
        });
    }

    // --- Centralized Click Delegation (dynamic buttons) ---
    document.body.addEventListener('click', e => {
        // Notification item click (mark as read & view request)
        const notifItem = e.target.closest('.notification-item');
        if (notifItem) {
            const notifId = notifItem.dataset.id;
            const reqId = notifItem.dataset.requestId;
            toggleNotificationDropdown(false);
            handleNotificationClick(notifId, reqId);
            return;
        }

        // Navigation links (Sidebar, Quick Actions & Mobile Bottom Dock)
        const navLink = e.target.closest('.nav-link, .mobile-nav-btn[data-section]');
        if (navLink && navLink.dataset.section) {
            e.preventDefault();
            showSection(navLink.dataset.section);
            return;
        }

        // Sidebar drawer toggle (mobile/tablet < 1024px) & desktop collapse toggle
        if (e.target.closest('#mobile-menu-open, #mobile-bottom-more-btn')) {
            const sidebar = document.getElementById('app-sidebar') || document.querySelector('.sidebar');
            if (sidebar?.classList.contains('open')) closeSidebarDrawer({ restoreFocus: true });
            else openSidebarDrawer();
            return;
        }
        if (e.target.closest('#mobile-menu-close, #sidebar-backdrop')) {
            closeSidebarDrawer({ restoreFocus: true });
            return;
        }
        if (e.target.closest('#sidebar-collapse-btn')) {
            const sidebar = document.getElementById('app-sidebar') || document.querySelector('.sidebar');
            setSidebarCollapsed(!sidebar?.classList.contains('is-collapsed'));
            return;
        }
        const openSidebar = document.querySelector('.sidebar.open');
        if (openSidebar && !e.target.closest('.sidebar')) {
            closeSidebarDrawer();
        }

        // Add item row
        if (e.target.closest('#add-item-btn')) {
            addRequestItemRow();
            return;
        }

        // Remove item row
        const removeItemBtn = e.target.closest('.remove-item-btn');
        if (removeItemBtn) {
            if (document.querySelectorAll('#items-container .item-row').length > 1) {
                removeItemBtn.closest('.item-row').remove();
                document.querySelectorAll('#items-container .item-row').forEach(r => validateRequestRowStock(r));
                updateTotalCost();
            } else {
                showNotification("You must have at least one item.", true);
            }
            return;
        }

        // Approve / Reject (with optional approval notes and item-level pin-out/rejections)
        const approveBtn = e.target.closest('.approve-btn');
        if (approveBtn) {
            const reqId = approveBtn.dataset.id;
            const card = approveBtn.closest('.approval-card');
            const notesInput = card ? card.querySelector(`.approval-notes-input[data-id="${reqId}"]`) : null;
            const notes = notesInput ? notesInput.value : '';
            const itemDecisions = card
                ? Array.from(card.querySelectorAll('.approval-item-toggle')).map(cb => {
                    const idx = parseInt(cb.dataset.index, 10);
                    const reasonInp = card.querySelector(`.approval-item-reason[data-index="${idx}"]`);
                    return {
                        index: idx,
                        approved: cb.checked,
                        reason: reasonInp ? reasonInp.value.trim() : ''
                    };
                })
                : null;
            updateRequestStatus(reqId, 'Approved', notes, { itemDecisions });
            return;
        }
        const rejectBtn = e.target.closest('.reject-btn');
        if (rejectBtn) {
            const reqId = rejectBtn.dataset.id;
            const card = rejectBtn.closest('.approval-card');
            const notesInput = card ? card.querySelector(`.approval-notes-input[data-id="${reqId}"]`) : null;
            const notes = notesInput ? notesInput.value : '';
            updateRequestStatus(reqId, 'Rejected', notes);
            return;
        }

        // Show add inventory item modal
        if (e.target.closest('#show-add-item-modal-btn')) { showItemModal(); return; }

        // Show receive goods / fill store modal
        if (e.target.closest('#show-receive-modal-btn')) { showReceiveModal(); return; }

        // Receive specific inventory item
        const receiveItemBtn = e.target.closest('.receive-item-btn');
        if (receiveItemBtn) {
            const itemId = receiveItemBtn.dataset.id;
            const item = state.inventoryItemsCache.find(i => i.id === itemId);
            showReceiveModal(item);
            return;
        }

        // Issue inventory item
        const issueItemBtn = e.target.closest('.issue-item-btn');
        if (issueItemBtn) {
            const itemId = issueItemBtn.dataset.id;
            const item = state.inventoryItemsCache.find(i => i.id === itemId);
            if (item) {
                if (item.stock <= 0) {
                    showNotification(`${item.name} is completely out of stock. Cannot issue!`, true);
                    return;
                }
                showIssueModal(item);
            } else {
                showNotification("Item details not found.", true);
            }
            return;
        }

        // View item audit trail & movement history
        const viewHistoryBtn = e.target.closest('.view-item-history-btn');
        if (viewHistoryBtn) {
            const itemId = viewHistoryBtn.dataset.id;
            const item = (state.inventoryItemsCache || []).find(i => i.id === itemId);
            showStockLogModal(item || null);
            return;
        }

        // View Stock Movement Log (header button via delegation)
        if (e.target.closest('#view-stock-log-btn')) {
            showStockLogModal(null);
            return;
        }

        // View Stock Reconciliation (header & report buttons via delegation)
        if (e.target.closest('#view-stock-reconciliation-btn') || e.target.closest('#report-stock-reconciliation-btn')) {
            showStockReconciliationModal();
            return;
        }

        // Shared Date-Range quick preset & modal range query triggers (Spark Plan guard)
        const presetBtn = e.target.closest('.date-range-preset-btn');
        if (presetBtn) {
            const target = presetBtn.dataset.target;
            const preset = presetBtn.dataset.preset;
            const { fromDate, toDate } = getPresetDateRangeIso(preset);
            if (target === 'my-requests') {
                const fEl = document.getElementById('my-requests-from-date');
                const tEl = document.getElementById('my-requests-to-date');
                if (fEl) fEl.value = fromDate;
                if (tEl) tEl.value = toDate;
                loadMyRequestsByDateRange(fromDate, toDate);
            } else if (target === 'reports') {
                const fEl = document.getElementById('from-date-filter');
                const tEl = document.getElementById('to-date-filter');
                if (fEl) fEl.value = fromDate;
                if (tEl) tEl.value = toDate;
                loadReportsByDateRange(fromDate, toDate);
            } else if (target === 'stock-log') {
                const fEl = document.getElementById('stock-log-from-date');
                const tEl = document.getElementById('stock-log-to-date');
                if (fEl) fEl.value = fromDate;
                if (tEl) tEl.value = toDate;
                loadStockMovementsByDateRange(fromDate, toDate, { targetView: 'log' });
            } else if (target === 'recon') {
                const fEl = document.getElementById('recon-from-date');
                const tEl = document.getElementById('recon-to-date');
                if (fEl) fEl.value = fromDate;
                if (tEl) tEl.value = toDate;
                loadStockMovementsByDateRange(fromDate, toDate, { targetView: 'recon' });
            }
            return;
        }
        if (e.target.closest('#load-stock-log-range-btn')) {
            const fromDate = document.getElementById('stock-log-from-date')?.value || '';
            const toDate = document.getElementById('stock-log-to-date')?.value || '';
            loadStockMovementsByDateRange(fromDate, toDate, { targetView: 'log' });
            return;
        }
        if (e.target.closest('#load-recon-range-btn')) {
            const fromDate = document.getElementById('recon-from-date')?.value || '';
            const toDate = document.getElementById('recon-to-date')?.value || '';
            loadStockMovementsByDateRange(fromDate, toDate, { targetView: 'recon' });
            return;
        }

        // Physical Stocktake / Count Sheet Modal
        if (e.target.closest('#open-stocktake-btn')) {
            showStocktakeModal();
            return;
        }
        if (e.target.closest('#open-waste-modal-btn')) {
            showWasteModal();
            return;
        }
        if (e.target.closest('#load-waste-summary-btn')) {
            handleLoadWasteReport();
            return;
        }
        if (e.target.closest('#open-transfer-modal-btn')) {
            showTransferModal();
            return;
        }
        if (e.target.closest('#view-transfers-history-btn')) {
            handleLoadTransferHistory();
            return;
        }
        if (e.target.closest('#print-shelf-labels-btn')) {
            downloadShelfLabelsPdf();
            return;
        }
        if (e.target.closest('#stocktake-print-pdf-btn')) {
            downloadStocktakeSheetPdf();
            return;
        }
        if (e.target.closest('#stocktake-post-btn')) {
            handlePostStocktakeAdjustments();
            return;
        }

        // Auto-baseline opening stock (all items)
        if (e.target.closest('#recon-auto-baseline-btn')) {
            handleBaselineOpeningStock();
            return;
        }

        // Baseline opening stock (single item)
        const setSingleBaselineBtn = e.target.closest('.set-single-baseline-btn');
        if (setSingleBaselineBtn) {
            handleBaselineOpeningStock(setSingleBaselineBtn.dataset.id);
            return;
        }

        // Edit inventory item
        const editItemBtn = e.target.closest('.edit-item-btn');
        if (editItemBtn) {
            getDoc(doc(state.db, 'inventory', editItemBtn.dataset.id)).then(docSnap => {
                if (docSnap.exists()) showItemModal({ id: docSnap.id, ...docSnap.data() });
            }).catch(error => {
                console.error("Error fetching item for edit:", error);
                showNotification("Failed to load item for editing.", true);
            });
            return;
        }

        // Delete inventory item
        const deleteItemBtn = e.target.closest('.delete-item-btn');
        if (deleteItemBtn) { deleteInventoryItem(deleteItemBtn.dataset.id); return; }

        // Mark request as received
        const markReceivedBtn = e.target.closest('.mark-received-btn');
        if (markReceivedBtn) { markRequestAsReceived(markReceivedBtn.dataset.id); return; }

        // View request details
        const viewRequestBtn = e.target.closest('.view-request-btn');
        if (viewRequestBtn) {
            const reqId = viewRequestBtn.dataset.id;
            const req = state.allRequestsCache.find(r => r.id === reqId);
            if (req) { showRequestDetailsModal(req); }
            else { showNotification("Request details not found.", true); }
            return;
        }

        // Cancel pending request (creator / Admin)
        const cancelReqBtn = e.target.closest('.cancel-request-btn');
        if (cancelReqBtn) {
            handleCancelPendingRequest(cancelReqBtn.dataset.id);
            return;
        }

        // Archive / restore closed request (Admin / GM)
        const toggleArchiveBtn = e.target.closest('.toggle-archive-request-btn');
        if (toggleArchiveBtn) {
            handleToggleArchiveRequest(toggleArchiveBtn.dataset.id, toggleArchiveBtn.dataset.archive === 'true');
            return;
        }

        // One-click Auto-Replenishment Draft Restock PO
        const autoReplenishBtn = e.target.closest('#auto-replenish-po-btn');
        if (autoReplenishBtn) {
            handleGenerateReplenishmentPO();
            return;
        }

        // Department / GM decision on Purchasing Cash-Shortage Partial Qty Consent
        const acceptShortageBtn = e.target.closest('.accept-qty-shortage-btn');
        if (acceptShortageBtn) {
            handleQtyConsentDecision(acceptShortageBtn.dataset.id, 'accept');
            return;
        }
        const declineShortageBtn = e.target.closest('.decline-qty-shortage-btn');
        if (declineShortageBtn) {
            handleQtyConsentDecision(declineShortageBtn.dataset.id, 'hold');
            return;
        }

        // Print / Download official Voucher PDFs (SRV, SIV, PR, PO, GRN, RTV)
        const voucherPdfBtn = e.target.closest('.download-voucher-pdf-btn');
        if (voucherPdfBtn) {
            downloadRequestVoucherPdf(voucherPdfBtn.dataset.id);
            return;
        }
        const srvPdfBtn = e.target.closest('.download-srv-pdf-btn');
        if (srvPdfBtn) {
            downloadSrvPdf(srvPdfBtn.dataset.id);
            return;
        }
        const sivPdfBtn = e.target.closest('.download-siv-pdf-btn');
        if (sivPdfBtn) {
            downloadSivPdf(sivPdfBtn.dataset.id);
            return;
        }
        const prPdfBtn = e.target.closest('.download-pr-pdf-btn');
        if (prPdfBtn) {
            downloadPrPdf(prPdfBtn.dataset.id);
            return;
        }
        const poPdfBtn = e.target.closest('.download-po-pdf-btn');
        if (poPdfBtn) {
            downloadPoPdf(poPdfBtn.dataset.id);
            return;
        }
        const grnPdfBtn = e.target.closest('.download-grn-pdf-btn');
        if (grnPdfBtn) {
            downloadGrnPdf(grnPdfBtn.dataset.id);
            return;
        }
        const woPdfBtn = e.target.closest('.download-wo-pdf-btn');
        if (woPdfBtn) {
            downloadWoPdf(woPdfBtn.dataset.id);
            return;
        }
        const jccPdfBtn = e.target.closest('.download-jcc-pdf-btn');
        if (jccPdfBtn) {
            downloadJccPdf(jccPdfBtn.dataset.id);
            return;
        }
        const completeSvcBtn = e.target.closest('.complete-service-btn');
        if (completeSvcBtn) {
            const req = (state.allRequestsCache || []).find(r => r.id === completeSvcBtn.dataset.id);
            if (req) showCompleteServiceModal(req);
            return;
        }
        const renewSvcBtn = e.target.closest('.renew-service-btn');
        if (renewSvcBtn) {
            const req = (state.allRequestsCache || []).find(r => r.id === renewSvcBtn.dataset.id);
            if (req) duplicateRequestToForm(req);
            return;
        }
        const editSvcCatBtn = e.target.closest('.edit-service-cat-btn');
        if (editSvcCatBtn) {
            showRenameServiceCategoryModal(editSvcCatBtn.dataset.category);
            return;
        }
        const delSvcCatBtn = e.target.closest('.delete-service-cat-btn');
        if (delSvcCatBtn) {
            handleDeleteServiceCategory(delSvcCatBtn.dataset.category);
            return;
        }
        const editSvcItemBtn = e.target.closest('.edit-service-item-btn');
        if (editSvcItemBtn) {
            const item = (state.serviceCatalogCache || []).find(i => i.id === editSvcItemBtn.dataset.id);
            if (item) showServiceItemModal(item);
            return;
        }
        const delSvcItemBtn = e.target.closest('.delete-service-item-btn');
        if (delSvcItemBtn) {
            handleDeleteServiceItem(delSvcItemBtn.dataset.id);
            return;
        }
        const reqSvcItemBtn = e.target.closest('.request-service-item-btn');
        if (reqSvcItemBtn) {
            const item = (state.serviceCatalogCache || []).find(i => i.id === reqSvcItemBtn.dataset.id);
            if (item) applyServiceCatalogItemToForm(item, { switchSection: true });
            return;
        }
        const rtvPdfBtn = e.target.closest('.download-rtv-pdf-btn');
        if (rtvPdfBtn) {
            downloadRtvPdf(rtvPdfBtn.dataset.id);
            return;
        }
        const rfqModalBtn = e.target.closest('.open-rfq-modal-btn');
        if (rfqModalBtn) {
            const req = (state.allRequestsCache || []).find(r => r.id === rfqModalBtn.dataset.id);
            if (req) showRfqModal(req);
            return;
        }
        const rfqPdfBtn = e.target.closest('.download-rfq-pdf-btn');
        if (rfqPdfBtn) {
            downloadRfqPdf(rfqPdfBtn.dataset.id);
            return;
        }
        const assetHistBtn = e.target.closest('.view-asset-history-btn');
        if (assetHistBtn) {
            handleOpenAssetHistory(assetHistBtn.dataset.asset || '', assetHistBtn.dataset.name || '');
            return;
        }
        const rsnModalBtn = e.target.closest('.open-rsn-modal-btn');
        if (rsnModalBtn) {
            const req = (state.allRequestsCache || []).find(r => r.id === rsnModalBtn.dataset.id);
            if (req) showRsnModal(req);
            return;
        }
        const rsnPdfBtn = e.target.closest('.download-rsn-pdf-btn');
        if (rsnPdfBtn) {
            downloadRsnPdf(rsnPdfBtn.dataset.id);
            return;
        }
        const stvPdfBtn = e.target.closest('.download-stv-pdf-btn');
        if (stvPdfBtn) {
            downloadStvPdf(stvPdfBtn.dataset.id);
            return;
        }

        // Vendor Directory actions
        const editVendorBtn = e.target.closest('.edit-vendor-btn');
        if (editVendorBtn) {
            handleEditVendor(editVendorBtn.dataset.id);
            return;
        }
        const deleteVendorBtn = e.target.closest('.delete-vendor-btn');
        if (deleteVendorBtn) {
            handleDeleteVendor(deleteVendorBtn.dataset.id);
            return;
        }

        // User Management actions
        const editUserBtn = e.target.closest('.edit-user-btn');
        if (editUserBtn) {
            handleEditUser(editUserBtn.dataset.id);
            return;
        }

        const resetPwdBtn = e.target.closest('.reset-pwd-user-btn');
        if (resetPwdBtn) {
            handleResetUserPassword(resetPwdBtn.dataset.id, resetPwdBtn.dataset.email);
            return;
        }

        const deleteUserBtn = e.target.closest('.delete-user-btn');
        if (deleteUserBtn) {
            handleDeleteUser(deleteUserBtn.dataset.id, deleteUserBtn.dataset.email);
            return;
        }

        // Settings actions (delete department / remove role column)
        const deleteDeptBtn = e.target.closest('.delete-dept-btn');
        if (deleteDeptBtn) {
            handleDeleteDepartment(deleteDeptBtn.dataset.department);
            return;
        }
        const removeRoleBtn = e.target.closest('.remove-role-btn');
        if (removeRoleBtn) {
            handleRemoveRole(removeRoleBtn.dataset.role);
            return;
        }

        // Pagination controls (client-side UI paging + cloud cursor Load Older)
        const pageBtn = e.target.closest('.table-page-btn');
        if (pageBtn) {
            const table = pageBtn.dataset.table;
            const delta = pageBtn.dataset.dir === 'next' ? 1 : -1;
            if (table === 'my-requests') {
                state.myRequestsUiPage = Math.max(1, (state.myRequestsUiPage || 1) + delta);
                renderMyRequests(state.allRequestsCache, document.getElementById('my-requests-search')?.value || '');
            } else if (table === 'inventory') {
                state.inventoryUiPage = Math.max(1, (state.inventoryUiPage || 1) + delta);
                renderInventory(state.inventoryItemsCache, document.getElementById('inventory-search')?.value || '');
            } else if (table === 'reports') {
                state.reportsUiPage = Math.max(1, (state.reportsUiPage || 1) + delta);
                applyReportFilters();
            } else if (table === 'movements') {
                state.stockMovementsUiPage = Math.max(1, (state.stockMovementsUiPage || 1) + delta);
                renderStockMovements(state.stockMovementsCache);
            } else if (table === 'recon') {
                state.reconUiPage = Math.max(1, (state.reconUiPage || 1) + delta);
                renderReconciliationContent();
            } else if (table === 'vendors') {
                state.vendorsUiPage = Math.max(1, (state.vendorsUiPage || 1) + delta);
                renderVendorsTable(state.vendorsCache, document.getElementById('vendors-search')?.value || '');
            }
            return;
        }
        if (e.target.closest('#load-older-requests-btn')) {
            loadMoreRequests();
            return;
        }
        if (e.target.closest('#load-older-movements-btn')) {
            loadMoreStockMovements({ loadAll: false });
            return;
        }
        if (e.target.closest('#recon-load-full-ledger-btn')) {
            loadMoreStockMovements({ loadAll: true });
            return;
        }

        // Dashboard Admin Backup Reminder shortcut + Backup/Restore dynamic controls
        if (e.target.closest('#goto-backup-settings-btn')) {
            showSection('settings');
            setTimeout(() => document.getElementById('backup-recovery-card')?.scrollIntoView({ behavior: 'smooth' }), 50);
            return;
        }
        const togglePassBtn = e.target.closest('.toggle-pass-btn');
        if (togglePassBtn) {
            const targetId = togglePassBtn.dataset.target;
            const inp = targetId ? document.getElementById(targetId) : null;
            if (inp) {
                inp.type = inp.type === 'password' ? 'text' : 'password';
                const icon = togglePassBtn.querySelector('i');
                if (icon) icon.className = inp.type === 'password' ? 'fas fa-eye' : 'fas fa-eye-slash';
            }
            return;
        }
        const restoreCloudBtn = e.target.closest('.restore-cloudinary-log-btn');
        if (restoreCloudBtn) {
            handleLoadCloudinaryBackup(restoreCloudBtn.dataset.url);
            return;
        }
        if (e.target.closest('#restore-execute-btn')) {
            handleExecuteRestore();
            return;
        }
        if (e.target.closest('#restore-cancel-btn')) {
            handleCancelRestore();
            return;
        }

        // Flow filter buttons (All, Dept Requisitions, Purchase Orders)
        const flowBtn = e.target.closest('.flow-filter-btn');
        if (flowBtn) {
            const flow = flowBtn.dataset.flow;
            state.requestFlowFilter = flow;
            state.myRequestsUiPage = 1;
            document.querySelectorAll('.flow-filter-btn').forEach(btn => {
                if (btn.dataset.flow === flow) {
                    btn.className = 'flow-filter-btn px-3 py-1.5 text-xs font-semibold rounded-md transition-colors bg-white dark:bg-gray-700 text-hotel-primary dark:text-white shadow-sm';
                } else {
                    btn.className = 'flow-filter-btn px-3 py-1.5 text-xs font-semibold rounded-md transition-colors text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white';
                }
            });
            renderMyRequests(state.allRequestsCache, document.getElementById('my-requests-search')?.value || '');
            return;
        }

        // Flow A: Issue Requisition (Storekeeper action)
        const issueReqBtn = e.target.closest('.issue-req-btn');
        if (issueReqBtn) {
            const req = (state.allRequestsCache || []).find(r => r.id === issueReqBtn.dataset.id);
            if (req) { showIssueRequisitionModal(req); }
            else { showNotification("Requisition details not found.", true); }
            return;
        }

        // Flow B: Place Purchase Order with Vendor (Purchasing action)
        const orderPoBtn = e.target.closest('.order-po-btn');
        if (orderPoBtn) {
            const req = (state.allRequestsCache || []).find(r => r.id === orderPoBtn.dataset.id);
            if (req) { showOrderPOModal(req); }
            else { showNotification("Purchase order details not found.", true); }
            return;
        }

        // Flow B: Receive PO Goods into Store (Storekeeper action)
        const receivePoGoodsBtn = e.target.closest('.receive-po-goods-btn');
        if (receivePoGoodsBtn) {
            const req = (state.allRequestsCache || []).find(r => r.id === receivePoGoodsBtn.dataset.id);
            if (req) { showReceiveGoodsModal(req); }
            else { showNotification("Purchase order details not found.", true); }
            return;
        }

        // Close modals
        if (e.target.closest('#close-item-modal-btn') || e.target.closest('#cancel-item-modal-btn')) {
            hideItemModal();
            return;
        }
        if (e.target.closest('#close-receive-modal-btn') || e.target.closest('#cancel-receive-modal-btn')) {
            hideReceiveModal();
            return;
        }
        if (e.target.closest('#close-issue-modal-btn') || e.target.closest('#cancel-issue-modal-btn')) {
            hideIssueModal();
            return;
        }
        if (e.target.closest('#close-issue-requisition-modal-btn') || e.target.closest('#cancel-issue-requisition-modal-btn')) {
            hideIssueRequisitionModal();
            return;
        }
        if (e.target.closest('#close-order-po-modal-btn') || e.target.closest('#cancel-order-po-modal-btn')) {
            hideOrderPOModal();
            return;
        }
        if (e.target.closest('#close-receive-goods-modal-btn') || e.target.closest('#cancel-receive-goods-modal-btn')) {
            hideReceiveGoodsModal();
            return;
        }
        if (e.target.closest('#close-stock-log-btn') || e.target.closest('#close-stock-log-btn-bottom')) {
            hideStockLogModal();
            return;
        }
        if (e.target.closest('#close-stock-reconciliation-btn') || e.target.closest('#close-stock-reconciliation-btn-bottom')) {
            hideStockReconciliationModal();
            return;
        }
        if (e.target.closest('#close-user-modal-btn') || e.target.closest('#cancel-user-modal-btn')) {
            hideUserModal();
            return;
        }
        if (e.target.closest('#close-request-details-modal-btn')) {
            hideRequestDetailsModal();
            return;
        }
    });

    // Expose Android hardware/gesture Back navigation hook for MainActivity
    const modalClosers = {
        'confirm-modal': hideConfirmModal,
        'item-modal': hideItemModal,
        'receive-modal': hideReceiveModal,
        'issue-modal': hideIssueModal,
        'issue-requisition-modal': hideIssueRequisitionModal,
        'order-po-modal': hideOrderPOModal,
        'receive-goods-modal': hideReceiveGoodsModal,
        'complete-service-modal': hideCompleteServiceModal,
        'service-item-modal': hideServiceItemModal,
        'stock-log-modal': hideStockLogModal,
        'stock-reconciliation-modal': hideStockReconciliationModal,
        'stocktake-modal': hideStocktakeModal,
        'vendor-modal': hideVendorModal,
        'user-modal': hideUserModal,
        'request-details-modal': hideRequestDetailsModal,
        'record-payment-modal': hideRecordPaymentModal,
        'rtv-modal': hideReturnVendorModal,
        'attachments-modal': hideAttachmentsModal,
        'low-stock-modal': hideLowStockModal,
        'rfq-modal': hideRfqModal,
        'asset-history-modal': hideAssetHistoryModal,
        'rsn-modal': hideRsnModal,
        'waste-modal': hideWasteModal,
        'transfer-modal': hideTransferModal,
        'transfer-history-modal': hideTransferHistoryModal
    };

    window.handleAndroidBack = () => {
        const notifDropdown = document.getElementById('notification-dropdown');
        if (notifDropdown && !notifDropdown.classList.contains('hidden')) {
            toggleNotificationDropdown(false);
            return true;
        }
        const openModalId = Object.keys(modalClosers).find(id => {
            const el = document.getElementById(id);
            return el && !el.classList.contains('hidden');
        });
        if (openModalId) {
            modalClosers[openModalId]();
            return true;
        }
        const openSidebar = document.querySelector('.sidebar.open');
        if (openSidebar) {
            closeSidebarDrawer();
            return true;
        }
        const appContainer = document.getElementById('app-container');
        const isLoggedIn = appContainer && !appContainer.classList.contains('hidden');
        const activeSection = Array.from(document.querySelectorAll('.section-content'))
            .find(s => !s.classList.contains('hidden'));
        if (isLoggedIn && activeSection && activeSection.id !== 'dashboard') {
            showSection('dashboard');
            return true;
        }
        return false;
    };

    // Register lightweight offline-resilient App Shell Service Worker on web (skip native Capacitor schemes)
    if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()) {
        const isWebOrigin = window.location.protocol === 'https:' || window.location.hostname === 'localhost';
        if (isWebOrigin) {
            navigator.serviceWorker.register('/sw.js').catch(() => { /* ignore registration error */ });
        }
    }
});
