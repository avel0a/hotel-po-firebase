/**
 * Authentication and Firestore real-time listeners module.
 * Handles auth state changes, user profile loading, role-scoped bounded data subscriptions,
 * and admin backup status subscriptions.
 */

import state, { mergePaginatedCache, rebuildMergedRequestsCache } from './state.js?v=3.24.2';
import {
    normalizeRole, DEFAULT_HOTEL_SETTINGS, SERVICE_CATEGORIES, ROLES, resolveActiveRoles,
    ACTIVE_WORKFLOW_STATUSES, SPARK_QUERY_LIMITS, CREDIT_PAYMENT_TERMS_QUERY,
    getPresetDateRangeIso, validateDateRangeBounds, parseVoucherRefCandidates
} from './config.js?v=3.24.2';
import {
    initializeFirebaseApp, onAuthStateChanged, signOut,
    doc, collection, onSnapshot, query, where, orderBy, getDoc, getDocs, setDoc, serverTimestamp, limit, Timestamp
} from './firebase.js?v=3.24.2';
import {
    showLoadingOverlay, hideLoadingOverlay, showNotification, showSection,
    updateUIVisibility, hasPermission, hasAnyApprovalPermission, canUserViewAllRequests, applyHotelBranding,
    renderDashboard, renderDashboardCharts, updateStats,
    renderMyRequests, renderApprovals, renderInventory,
    renderBudgets, renderUsersTable, populateItemNameDatalist,
    populateReportFilters, applyReportFilters, renderStockMovements,
    refreshDepartmentSelects, refreshRoleSelects, renderDepartmentsList, renderPermissionsMatrix,
    renderNotificationBell, updateSidebarBadges, renderStoreOperations,
    renderBackupSectionUI, renderAttachmentsConfigUI, renderEmailConfigUI,
    updateAdminBackupReminder, renderVendorsTable, renderUnpaidCreditsBanner, renderServiceRenewalsBanner,
    renderExpiringBatchesBanner, showRequestDetailsModal, showTransferHistoryModal,
    refreshServiceCategorySelects, renderServiceCategoriesList, renderServiceCatalogTable
} from './ui.js?v=3.24.2';

/**
 * Initializes Firebase and sets up auth listener.
 */
export async function initializeFirebase() {
    showLoadingOverlay();
    try {
        initializeFirebaseApp();
        setupAuthListener();
    } catch (error) {
        console.error("Firebase initialization failed:", error);
        showNotification("Error connecting to the service.", true);
        hideLoadingOverlay();
    }
}

function resetDataCaches() {
    state.allRequestsCache = [];
    state.activeRequestsCache = [];
    state.unpaidCreditsCache = [];
    state.legacyCreditsCache = [];
    state.monthRequestsCache = [];
    state.myRequestsRangeCache = [];
    state.myRequestsRangeLoaded = false;
    state.myRequestsRangeFrom = '';
    state.myRequestsRangeTo = '';
    state.myRequestsRangeCapped = false;

    state.reportsRangeCache = [];
    state.reportsRangeLoaded = false;
    state.reportsRangeFrom = '';
    state.reportsRangeTo = '';
    state.reportsRangeCapped = false;

    state.dashboardPeriod = 'month';
    state.dashboardRangeCache = [];
    state.dashboardRangeLoaded = false;
    state.dashboardRangeFrom = '';
    state.dashboardRangeTo = '';
    state.dashboardRangeCapped = false;

    state.requestsLiveCache = [];
    state.requestsOlderCache = [];
    state.requestsHasMore = false;
    state.requestsLastDoc = null;
    state.requestsDidPaginateOlder = false;

    state.allUsersCache = [];
    state.inventoryItemsCache = [];
    state.budgetsCache = [];
    state.vendorsCache = [];
    state.serviceCategoriesCache = [];
    state.serviceCatalogCache = [];
    state.serviceCatalogUiPage = 1;

    state.stockMovementsCache = [];
    state.stockMovementsRangeLoaded = false;
    state.stockMovementsRangeFrom = '';
    state.stockMovementsRangeTo = '';
    state.stockMovementsRangeCapped = false;
    state.stockMovementsLiveCache = [];
    state.stockMovementsOlderCache = [];
    state.stockMovementsHasMore = false;
    state.stockMovementsLastDoc = null;
    state.stockMovementsDidPaginateOlder = false;

    state.notificationsCache = [];
    state.backupConfig = null;
    state.backupLogsCache = [];
    state.pendingRestoreData = null;

    state.myRequestsUiPage = 1;
    state.inventoryUiPage = 1;
    state.reportsUiPage = 1;
    state.stockMovementsUiPage = 1;
    state.reconUiPage = 1;
    state.vendorsUiPage = 1;
    state.stocktakeDraftCounts = {};
}

/**
 * Sets up Firebase auth state change listener.
 */
function setupAuthListener() {
    onAuthStateChanged(state.auth, async (user) => {
        if (user) {
            let authorized = false;
            try {
                authorized = await loadUserProfile(user);
            } catch (err) {
                console.error("Error loading user profile:", err);
            }
            if (authorized) {
                const loginPage = document.getElementById('login-page');
                const appContainer = document.getElementById('app-container');
                if (loginPage) loginPage.style.display = 'none';
                if (appContainer) appContainer.classList.remove('hidden');
            }
            hideLoadingOverlay();
        } else {
            state.userId = null;
            state.userRole = null;
            state.userDepartment = null;
            resetDataCaches();
            const loginPage = document.getElementById('login-page');
            const appContainer = document.getElementById('app-container');
            if (loginPage) loginPage.style.display = 'flex';
            if (appContainer) appContainer.classList.add('hidden');
            state.unsubscribers.forEach(unsub => unsub());
            state.unsubscribers = [];
            hideLoadingOverlay();
        }
    });
}

/**
 * Loads the user's profile from Firestore and sets role/department in state.
 * Blocks Suspended and Deleted accounts immediately.
 * @returns {Promise<boolean>} True if user is active and authorized
 */
async function loadUserProfile(user) {
    state.userId = user.uid;

    // Preload permissions, custom/department roles, and hotel branding settings
    try {
        const [permSnap, rolesSnap, generalSnap] = await Promise.all([
            getDoc(doc(state.db, 'settings', 'permissions')),
            getDoc(doc(state.db, 'settings', 'roles')),
            getDoc(doc(state.db, 'settings', 'general'))
        ]);
        if (permSnap.exists()) {
            state.rolePermissions = permSnap.data();
        }
        state.rolesCache = rolesSnap.exists() && Array.isArray(rolesSnap.data()?.roles)
            ? resolveActiveRoles(rolesSnap.data().roles, ROLES)
            : [...ROLES];
        state.hotelSettings = generalSnap.exists()
            ? { ...DEFAULT_HOTEL_SETTINGS, ...generalSnap.data() }
            : { ...DEFAULT_HOTEL_SETTINGS };
        applyHotelBranding();
        refreshRoleSelects();
    } catch (e) {
        console.warn("Could not preload settings:", e);
    }

    try {
        const userRef = doc(state.db, `users/${state.userId}`);
        const userDoc = await getDoc(userRef);
        if (userDoc.exists()) {
            const userData = userDoc.data();
            if (userData.status === 'Suspended' || userData.status === 'Deleted') {
                const msg = userData.status === 'Deleted'
                    ? "Your account access has been revoked. Please contact the administrator."
                    : "Your account has been suspended. Please contact the administrator.";
                showNotification(msg, true);
                await signOut(state.auth);
                return false;
            }
            state.userRole = userData.role;
            state.userDepartment = userData.department;

            const emailDisp = document.getElementById('user-email-display');
            const nameDisp = document.getElementById('user-name-display');
            const roleDisp = document.getElementById('user-role-display');
            const deptDisp = document.getElementById('user-department-display');
            const avatarBadge = document.getElementById('user-avatar-badge');
            if (emailDisp) emailDisp.textContent = user.email;
            if (nameDisp) nameDisp.textContent = user.email;
            if (roleDisp) roleDisp.textContent = normalizeRole(state.userRole);
            if (deptDisp) deptDisp.textContent = state.userDepartment || 'N/A';
            if (avatarBadge) avatarBadge.textContent = (user.email || 'U')[0].toUpperCase();

            updateUIVisibility();
            attachFirestoreListeners();
            return true;
        } else {
            // First-time login profile bootstrap (strictly constrained to 'User' in Firestore rules)
            state.userRole = 'User';
            state.userDepartment = 'Other';
            await setDoc(userRef, {
                email: user.email,
                role: state.userRole,
                department: state.userDepartment,
                status: 'Active',
                createdAt: serverTimestamp()
            });
            return await loadUserProfile(user);
        }
    } catch (err) {
        console.error("Error loading user profile document:", err);
        showNotification("Unable to load user profile. Access denied or connection issue.", true);
        await signOut(state.auth);
        return false;
    }
}

function getListenerScopeSignature(role) {
    const canViewAllRequests = canUserViewAllRequests(role);
    const canApproveAny = hasAnyApprovalPermission(role);
    const canBudgets = hasPermission(role, 'view_budgets') || hasPermission(role, 'manage_budgets');
    const canAuditMovements = hasPermission(role, 'view_audit_logs') || hasPermission(role, 'manage_inventory') || (canViewAllRequests && hasPermission(role, 'view_reports'));
    const canUsersDir = canViewAllRequests || hasPermission(role, 'manage_users');
    const canBackups = hasPermission(role, 'manage_backups');
    return [normalizeRole(role), canViewAllRequests, canApproveAny, canBudgets, canAuditMovements, canUsersDir, canBackups].join('|');
}

let activeListenerScopeKey = '';

/**
 * Attaches real-time Firestore listeners scoped by the signed-in user's permissions.
 * Uses bounded live queries (limit 500) plus cursor-based Load Older pagination so
 * large hotel datasets never freeze mobile browsers or exhaust Firestore Spark quotas.
 */
function attachFirestoreListeners() {
    if (!state.userId) return;

    activeListenerScopeKey = getListenerScopeSignature(state.userRole);

    state.unsubscribers.forEach(unsub => unsub());
    state.unsubscribers = [];

    state.activeRequestsCache = [];
    state.unpaidCreditsCache = [];
    state.legacyCreditsCache = [];
    state.monthRequestsCache = [];
    state.myRequestsRangeCache = [];
    state.myRequestsRangeLoaded = false;
    state.myRequestsRangeFrom = '';
    state.myRequestsRangeTo = '';
    state.myRequestsRangeCapped = false;
    state.reportsRangeCache = [];
    state.reportsRangeLoaded = false;
    state.reportsRangeFrom = '';
    state.reportsRangeTo = '';
    state.reportsRangeCapped = false;
    state.dashboardRangeCache = [];
    state.dashboardRangeLoaded = false;
    state.dashboardRangeFrom = '';
    state.dashboardRangeTo = '';
    state.dashboardRangeCapped = false;

    state.requestsLiveCache = [];
    state.requestsOlderCache = [];
    state.requestsHasMore = false;
    state.requestsLastDoc = null;
    state.requestsDidPaginateOlder = false;

    state.stockMovementsCache = [];
    state.stockMovementsRangeLoaded = false;
    state.stockMovementsRangeFrom = '';
    state.stockMovementsRangeTo = '';
    state.stockMovementsRangeCapped = false;
    state.stockMovementsLiveCache = [];
    state.stockMovementsOlderCache = [];
    state.stockMovementsHasMore = false;
    state.stockMovementsLastDoc = null;
    state.stockMovementsDidPaginateOlder = false;

    const normRole = normalizeRole(state.userRole);
    const canApproveAny = hasAnyApprovalPermission(state.userRole);
    const canViewAllRequests = canUserViewAllRequests(state.userRole);

    const getCreatedAtMs = (req) => {
        const ts = req?.createdAt;
        if (!ts) return 0;
        if (typeof ts.toMillis === 'function') return ts.toMillis();
        if (typeof ts.toDate === 'function') return ts.toDate().getTime();
        if (typeof ts.seconds === 'number') return ts.seconds * 1000;
        const parsed = new Date(ts).getTime();
        return Number.isFinite(parsed) ? parsed : 0;
    };

    const renderAfterRequestsChange = () => {
        state.allRequestsCache = rebuildMergedRequestsCache(state);
        const searchVal = document.getElementById('my-requests-search')?.value || '';
        const runSafe = (label, fn) => {
            try { fn(); } catch (err) { console.error(`UI render error (${label}):`, err); }
        };
        runSafe('dashboard', () => renderDashboard(state.allRequestsCache));
        runSafe('myRequests', () => renderMyRequests(null, searchVal));
        runSafe('budgets', () => renderBudgets(state.budgetsCache, state.allRequestsCache));
        if (canApproveAny || hasPermission(state.userRole, 'override_qty_consent') || normRole === 'General Manager' || normRole === 'Finance Manager' || normRole === 'System Administrator') {
            runSafe('approvals', () => renderApprovals(state.allRequestsCache));
        }
        runSafe('stats', () => updateStats(state.allRequestsCache, null));
        runSafe('charts', () => renderDashboardCharts(state.allRequestsCache));
        runSafe('reports', () => applyReportFilters());
        runSafe('badges', () => updateSidebarBadges());
        runSafe('storeOps', () => renderStoreOperations());
        runSafe('unpaidCredits', () => renderUnpaidCreditsBanner(state.allRequestsCache));
        runSafe('serviceRenewals', () => renderServiceRenewalsBanner(state.allRequestsCache));
        runSafe('vendors', () => renderVendorsTable(state.vendorsCache, document.getElementById('vendors-search')?.value || ''));
    };

    // Spark-safe bounded listener:
    // - Managers/Store/Purchasing listen ONLY to active/in-flight requests (not 500 completed docs)
    // - Normal users listen ONLY to their own newest 40 requests using the (createdBy, createdAt) index
    const requestsQuery = canViewAllRequests
        ? query(
            collection(state.db, 'requests'),
            where('status', 'in', ACTIVE_WORKFLOW_STATUSES),
            limit(SPARK_QUERY_LIMITS.STARTUP_ACTIVE)
        )
        : query(
            collection(state.db, 'requests'),
            where('createdBy', '==', state.userId),
            orderBy('createdAt', 'desc'),
            limit(SPARK_QUERY_LIMITS.STARTUP_USER_RECENT)
        );

    const reqUnsub = onSnapshot(requestsQuery, (snapshot) => {
        const liveRows = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        liveRows.sort((a, b) => getCreatedAtMs(b) - getCreatedAtMs(a));
        state.requestsHasMore = false;
        state.requestsLastDoc = null;
        state.activeRequestsCache = liveRows;
        state.requestsLiveCache = liveRows;
        renderAfterRequestsChange();
    }, error => {
        console.error("Error listening to requests:", error);
        showNotification("Error fetching requests. Check permissions or database indexes.", true);
    });
    state.unsubscribers.push(reqUnsub);

    // One-time bounded This Month read for Manager/Store Dashboard & Current Month Budgets (avoids re-reading completed docs on every snapshot)
    if (canViewAllRequests) {
        // Spark-safe live listener for open Unpaid / Partially Paid POs (including Received/Issued credit POs from prior months)
        const unpaidCreditsQ = query(
            collection(state.db, 'requests'),
            where('paymentStatus', 'in', ['Unpaid', 'Partially Paid']),
            limit(SPARK_QUERY_LIMITS.UNPAID_CREDITS)
        );
        const unpaidUnsub = onSnapshot(unpaidCreditsQ, (snapshot) => {
            state.unpaidCreditsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
            renderAfterRequestsChange();
        }, (err) => {
            console.warn("Could not listen to unpaid credit POs:", err);
        });
        state.unsubscribers.push(unpaidUnsub);

        // One-time bounded backfill read for pre-v3.16.0 credit POs that lack a stored paymentStatus field yet
        const legacyCreditsQ = query(
            collection(state.db, 'requests'),
            where('paymentTerms', 'in', CREDIT_PAYMENT_TERMS_QUERY),
            limit(SPARK_QUERY_LIMITS.UNPAID_CREDITS)
        );
        getDocs(legacyCreditsQ).then((snap) => {
            state.legacyCreditsCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
            renderAfterRequestsChange();
        }).catch((err) => {
            console.warn("Could not load historical credit POs:", err);
        });

        const monthPreset = getPresetDateRangeIso('month');
        const monthBounds = validateDateRangeBounds(monthPreset.fromDate, monthPreset.toDate);
        if (monthBounds.valid) {
            const monthQ = query(
                collection(state.db, 'requests'),
                where('createdAt', '>=', Timestamp.fromDate(monthBounds.startDate)),
                where('createdAt', '<=', Timestamp.fromDate(monthBounds.endDate)),
                orderBy('createdAt', 'desc'),
                limit(SPARK_QUERY_LIMITS.DASHBOARD_MONTH)
            );
            getDocs(monthQ).then((snap) => {
                state.monthRequestsCache = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                renderAfterRequestsChange();
            }).catch((err) => {
                console.warn("Could not load current month dashboard summary:", err);
            });
        }
    }

    // Inventory (active staff need catalog read for item lookup & requisition validation)
    const invUnsub = onSnapshot(query(collection(state.db, 'inventory'), orderBy("name")), (snapshot) => {
        state.inventoryItemsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        const searchVal = document.getElementById('inventory-search')?.value || '';
        renderInventory(state.inventoryItemsCache, searchVal);
        renderExpiringBatchesBanner(state.inventoryItemsCache);
        updateStats(null, state.inventoryItemsCache);
        populateItemNameDatalist();
    }, error => console.error("Error listening to inventory:", error));
    state.unsubscribers.push(invUnsub);

    // Budgets (restricted to view_budgets or manage_budgets)
    if (hasPermission(state.userRole, 'view_budgets') || hasPermission(state.userRole, 'manage_budgets')) {
        const budgetsUnsub = onSnapshot(query(collection(state.db, 'budgets')), (snapshot) => {
            state.budgetsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
            renderBudgets(state.budgetsCache, state.allRequestsCache);
            if (canApproveAny || normRole === 'General Manager' || normRole === 'Finance Manager' || normRole === 'System Administrator') {
                renderApprovals(state.allRequestsCache);
            }
        }, error => console.error("Error listening to budgets:", error));
        state.unsubscribers.push(budgetsUnsub);
    } else {
        state.budgetsCache = [];
    }

    // Approved Suppliers / Vendors Directory (active staff)
    const vendorsUnsub = onSnapshot(query(collection(state.db, 'vendors'), orderBy("name")), (snapshot) => {
        state.vendorsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        const searchVal = document.getElementById('vendors-search')?.value || '';
        renderVendorsTable(state.vendorsCache, searchVal);
        renderServiceCatalogTable(state.serviceCatalogCache);
    }, error => console.error("Error listening to vendors:", error));
    state.unsubscribers.push(vendorsUnsub);

    // Service Categories (single doc — 1 read) & Service Catalog Items (assets/contracts with vendor & inclusions)
    const svcCatsUnsub = onSnapshot(doc(state.db, 'settings', 'service_categories'), (snapshot) => {
        const list = snapshot.exists() && Array.isArray(snapshot.data()?.categories) && snapshot.data().categories.length > 0
            ? snapshot.data().categories
            : [...SERVICE_CATEGORIES];
        state.serviceCategoriesCache = list.map(c => String(c || '').trim()).filter(Boolean);
        refreshServiceCategorySelects();
        renderServiceCategoriesList();
    }, error => console.error("Error listening to service categories:", error));
    state.unsubscribers.push(svcCatsUnsub);

    const svcCatalogUnsub = onSnapshot(query(collection(state.db, 'service_catalog'), orderBy("name")), (snapshot) => {
        state.serviceCatalogCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        refreshServiceCategorySelects();
        renderServiceCategoriesList();
        renderServiceCatalogTable(state.serviceCatalogCache);
    }, error => console.error("Error listening to service catalog:", error));
    state.unsubscribers.push(svcCatalogUnsub);

    // Stock Movements Audit Trail is queried on-demand by Date Range inside Stock Log & Reconciliation
    // (avoids 500 startup reads per login to stay safely under Spark plan daily read limits).
    state.stockMovementsCache = [];

    // Users directory (for privileged roles and report filters)
    if (canViewAllRequests || hasPermission(state.userRole, 'manage_users') || normRole === 'System Administrator') {
        const usersUnsub = onSnapshot(collection(state.db, 'users'), (snapshot) => {
            state.allUsersCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
            if (hasPermission(state.userRole, 'manage_users')) {
                const searchVal = document.getElementById('users-search')?.value || '';
                renderUsersTable(state.allUsersCache, searchVal);
            }
            refreshRoleSelects();
            populateReportFilters(state.allUsersCache);
        }, error => console.error("Error listening to users:", error));
        state.unsubscribers.push(usersUnsub);
    }

    // Hotel Departments
    const deptsUnsub = onSnapshot(query(collection(state.db, 'departments'), orderBy("name")), (snapshot) => {
        state.departmentsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        refreshDepartmentSelects();
        refreshRoleSelects();
        renderDepartmentsList();
    }, error => console.error("Error listening to departments:", error));
    state.unsubscribers.push(deptsUnsub);

    // Custom / Department Roles list (single doc — 1 read)
    const rolesUnsub = onSnapshot(doc(state.db, 'settings', 'roles'), (snapshot) => {
        state.rolesCache = snapshot.exists() && Array.isArray(snapshot.data()?.roles)
            ? resolveActiveRoles(snapshot.data().roles, ROLES)
            : [...ROLES];
        refreshRoleSelects();
        renderPermissionsMatrix();
        if (hasPermission(state.userRole, 'manage_users')) {
            const searchVal = document.getElementById('users-search')?.value || '';
            renderUsersTable(state.allUsersCache, searchVal);
        }
    }, error => console.error("Error listening to roles:", error));
    state.unsubscribers.push(rolesUnsub);

    // Role Permissions Settings — updates UI buttons live AND re-scopes listeners if role capabilities expanded/restricted
    const permUnsub = onSnapshot(doc(state.db, 'settings', 'permissions'), (snapshot) => {
        state.rolePermissions = snapshot.exists() ? snapshot.data() : {};
        updateUIVisibility();
        renderPermissionsMatrix();

        const nextScopeKey = getListenerScopeSignature(state.userRole);
        if (nextScopeKey !== activeListenerScopeKey) {
            attachFirestoreListeners();
            return;
        }

        const reqSearch = document.getElementById('my-requests-search')?.value || '';
        const invSearch = document.getElementById('inventory-search')?.value || '';
        const usersSearch = document.getElementById('users-search')?.value || '';
        renderDashboard(state.allRequestsCache);
        renderMyRequests(
            state.allRequestsCache.filter(r => canViewAllRequests || r.createdBy === state.userId),
            reqSearch
        );
        updateStats(state.allRequestsCache, state.inventoryItemsCache);
        renderDashboardCharts(state.allRequestsCache);
        renderApprovals(state.allRequestsCache);
        renderInventory(state.inventoryItemsCache, invSearch);
        renderStoreOperations();
        applyReportFilters();
        if (hasPermission(state.userRole, 'manage_users')) {
            renderUsersTable(state.allUsersCache, usersSearch);
        }
        renderNotificationBell();
        updateSidebarBadges();
        renderUnpaidCreditsBanner(state.allRequestsCache);
        renderServiceRenewalsBanner(state.allRequestsCache);
        renderExpiringBatchesBanner(state.inventoryItemsCache);
    }, error => console.error("Error listening to role permissions:", error));
    state.unsubscribers.push(permUnsub);

    // General Hotel Branding & Currency Settings
    const generalUnsub = onSnapshot(doc(state.db, 'settings', 'general'), (snapshot) => {
        state.hotelSettings = snapshot.exists()
            ? { ...DEFAULT_HOTEL_SETTINGS, ...snapshot.data() }
            : { ...DEFAULT_HOTEL_SETTINGS };
        applyHotelBranding();
        renderInventory(state.inventoryItemsCache, document.getElementById('inventory-search')?.value || '');
        renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
        renderBudgets(state.budgetsCache, state.allRequestsCache);
        const updateTotalsBtn = document.getElementById('req-add-vat-checkbox');
        if (updateTotalsBtn) updateTotalsBtn.dispatchEvent(new Event('change'));
    }, error => console.error("Error listening to general settings:", error));
    state.unsubscribers.push(generalUnsub);

    // Non-secret Cloudinary PO Attachments config (readable by active staff for direct uploads)
    const attachCfgUnsub = onSnapshot(doc(state.db, 'settings', 'attachments'), (snapshot) => {
        state.attachmentsConfig = snapshot.exists() ? snapshot.data() : null;
        renderAttachmentsConfigUI();
    }, error => console.warn("Error listening to attachments config:", error));
    state.unsubscribers.push(attachCfgUnsub);

    // Non-secret EmailJS config (optional Spark-compatible email alerts)
    const emailCfgUnsub = onSnapshot(doc(state.db, 'settings', 'email'), (snapshot) => {
        state.emailConfig = snapshot.exists() ? snapshot.data() : null;
        renderEmailConfigUI();
    }, error => console.warn("Error listening to email config:", error));
    state.unsubscribers.push(emailCfgUnsub);

    // Backup Config & History Listener (Admin or manage_backups permission)
    if (hasPermission(state.userRole, 'manage_backups')) {
        const backupsUnsub = onSnapshot(collection(state.db, 'backups'), (snapshot) => {
            let cfg = null;
            const logs = [];
            snapshot.docs.forEach(d => {
                if (d.id === 'config') {
                    cfg = { id: d.id, ...d.data() };
                } else {
                    logs.push({ id: d.id, ...d.data() });
                }
            });
            logs.sort((a, b) => {
                const ta = a.createdAt?.toDate ? a.createdAt.toDate().getTime() : new Date(a.createdAtIso || 0).getTime();
                const tb = b.createdAt?.toDate ? b.createdAt.toDate().getTime() : new Date(b.createdAtIso || 0).getTime();
                return tb - ta;
            });
            state.backupConfig = cfg;
            state.backupLogsCache = logs.slice(0, 20);
            renderBackupSectionUI();
            updateAdminBackupReminder();
        }, error => console.warn("Error listening to backups:", error));
        state.unsubscribers.push(backupsUnsub);
    } else {
        state.backupConfig = null;
        state.backupLogsCache = [];
        updateAdminBackupReminder();
    }

    // In-App Notifications — database-enforced audience scoping via visibleTo tags
    // Admins audit latest 20 globally; non-Admins subscribe strictly to own uid + role using simple array-contains queries.
    if (normRole === 'System Administrator') {
        const notifsQuery = query(
            collection(state.db, 'notifications'),
            orderBy('createdAt', 'desc'),
            limit(SPARK_QUERY_LIMITS.NOTIFICATIONS)
        );
        const notifsUnsub = onSnapshot(notifsQuery, (snapshot) => {
            state.notificationsCache = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
            renderNotificationBell();
            updateSidebarBadges();
        }, error => console.error("Error listening to notifications:", error));
        state.unsubscribers.push(notifsUnsub);
    } else {
        const perStreamLimit = Math.max(10, Math.ceil(SPARK_QUERY_LIMITS.NOTIFICATIONS * 0.75));
        let personalNotifs = [];
        let roleNotifs = [];
        const syncMergedNotifs = () => {
            const byId = new Map();
            [...personalNotifs, ...roleNotifs].forEach(n => {
                if (n && n.id) byId.set(n.id, n);
            });
            state.notificationsCache = Array.from(byId.values())
                .sort((a, b) => getCreatedAtMs(b) - getCreatedAtMs(a))
                .slice(0, SPARK_QUERY_LIMITS.NOTIFICATIONS);
            renderNotificationBell();
            updateSidebarBadges();
        };
        const personalQ = query(
            collection(state.db, 'notifications'),
            where('visibleTo', 'array-contains', `uid:${state.userId}`),
            orderBy('createdAt', 'desc'),
            limit(perStreamLimit)
        );
        const roleQ = query(
            collection(state.db, 'notifications'),
            where('visibleTo', 'array-contains', `role:${normRole}`),
            orderBy('createdAt', 'desc'),
            limit(perStreamLimit)
        );
        state.unsubscribers.push(
            onSnapshot(personalQ, (snapshot) => {
                personalNotifs = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
                syncMergedNotifs();
            }, error => console.error("Error listening to personal notifications:", error)),
            onSnapshot(roleQ, (snapshot) => {
                roleNotifs = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
                syncMergedNotifs();
            }, error => console.error("Error listening to role notifications:", error))
        );
    }

    // Automatically verify & open QR-scanned voucher (?ref=...) or shelf SKU (?sku=...) once signed in
    setTimeout(() => { resolvePendingQrDeepLink(); }, 650);
}

let _qrDeepLinkHandled = false;
async function resolvePendingQrDeepLink() {
    if (_qrDeepLinkHandled || !state.userId || !state.db) return;
    let params;
    try { params = new URLSearchParams(window.location.search); } catch (_) { return; }
    const qrRef = (params.get('ref') || '').trim();
    const qrSku = (params.get('sku') || '').trim();
    if (!qrRef && !qrSku) return;
    _qrDeepLinkHandled = true;
    try { window.history.replaceState({}, '', window.location.pathname); } catch (_) { /* ignore */ }

    if (qrSku) {
        showSection('inventory');
        const invSearch = document.getElementById('inventory-search');
        if (invSearch) invSearch.value = qrSku;
        renderInventory(state.inventoryItemsCache, qrSku);
        showNotification(`Verified Shelf SKU: ${qrSku}`);
        return;
    }

    const candidates = parseVoucherRefCandidates(qrRef);
    const upper = qrRef.toUpperCase();
    try {
        if (upper.startsWith('STV-')) {
            const q = query(collection(state.db, 'store_transfers'), where('stvNo', '==', upper), limit(1));
            const snap = await getDocs(q);
            if (!snap.empty) {
                const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
                state.transfersCache = list;
                showTransferHistoryModal(list);
                showNotification(`Verified Store Transfer: ${upper}`);
                return;
            }
        }
        let matched = (state.allRequestsCache || []).find(r => candidates.includes(String(r.requestNumber || '').trim().toUpperCase()));
        if (!matched) {
            for (const cand of candidates) {
                const q = query(collection(state.db, 'requests'), where('requestNumber', '==', cand), limit(1));
                const snap = await getDocs(q);
                if (!snap.empty) {
                    matched = { id: snap.docs[0].id, ...snap.docs[0].data() };
                    break;
                }
            }
        }
        if (matched) {
            showRequestDetailsModal({ ...matched, _qrVerified: true, _qrScannedCode: upper });
            showNotification(`Verified Authentic Record: ${matched.requestNumber || upper} (${matched.status})`);
        } else {
            showNotification(`Could not find "${qrRef}" — check your access or search in My Requests / Reports.`, true);
        }
    } catch (err) {
        console.warn('QR lookup error:', err?.message || err);
        showNotification(`Unable to verify "${qrRef}" (permission denied or offline).`, true);
    }
}
