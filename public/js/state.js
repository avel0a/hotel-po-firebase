/**
 * Shared application state module.
 * All mutable state is centralized here for easy access across modules.
 */

const state = {
    // Firebase instances
    app: null,
    auth: null,
    db: null,

    // Current user info
    userId: null,
    userRole: null,
    userDepartment: null,

    // Firestore listener unsubscribe functions
    unsubscribers: [],

    // Data caches (populated by real-time listeners + cursor pagination)
    allRequestsCache: [],
    allUsersCache: [],
    inventoryItemsCache: [],
    budgetsCache: [],
    stockMovementsCache: [],
    departmentsCache: [],
    rolesCache: [],
    vendorsCache: [],
    serviceCategoriesCache: [],
    serviceCatalogCache: [],
    serviceCatalogUiPage: 1,
    notificationsCache: [],
    rolePermissions: {},
    hotelSettings: null,

    // Admin backup & Cloudinary settings cache
    backupConfig: null,
    attachmentsConfig: null,
    emailConfig: null,
    backupLogsCache: [],
    pendingRestoreData: null,

    // Firestore bounded live queues + user-selected Date Range caches (Spark Plan read guard)
    requestsPageSize: 150,
    activeRequestsCache: [],
    unpaidCreditsCache: [],
    legacyCreditsCache: [],
    monthRequestsCache: [],
    myRequestsRangeCache: [],
    myRequestsRangeLoaded: false,
    myRequestsRangeFrom: '',
    myRequestsRangeTo: '',
    myRequestsRangeCapped: false,

    reportsRangeCache: [],
    reportsRangeLoaded: false,
    reportsRangeFrom: '',
    reportsRangeTo: '',
    reportsRangeCapped: false,

    dashboardRangeCache: [],
    dashboardRangeLoaded: false,
    dashboardRangeFrom: '',
    dashboardRangeTo: '',
    dashboardRangeCapped: false,

    requestsLiveCache: [],
    requestsOlderCache: [],
    requestsHasMore: false,
    requestsLastDoc: null,
    requestsDidPaginateOlder: false,

    stockMovementsPageSize: 300,
    stockMovementsRangeLoaded: false,
    stockMovementsRangeFrom: '',
    stockMovementsRangeTo: '',
    stockMovementsRangeCapped: false,
    stockMovementsLiveCache: [],
    stockMovementsOlderCache: [],
    stockMovementsHasMore: false,
    stockMovementsLastDoc: null,
    stockMovementsDidPaginateOlder: false,

    // Client-side UI table pagination state
    myRequestsUiPage: 1,
    myRequestsUiPageSize: 25,
    inventoryUiPage: 1,
    inventoryUiPageSize: 50,
    reportsUiPage: 1,
    reportsUiPageSize: 50,
    stockMovementsUiPage: 1,
    stockMovementsUiPageSize: 50,
    stockLogFilterItem: null,
    reconUiPage: 1,
    reconUiPageSize: 50,
    vendorsUiPage: 1,
    vendorsUiPageSize: 25,
    stocktakeDraftCounts: {},

    // Chart.js instances (destroyed and recreated on data change)
    requestsStatusChart: null,
    requestsOverTimeChart: null,
    budgetChart: null,

    // Filtered requests for report PDF export
    currentFilteredRequests: [],

    // Inventory table sort state
    inventorySortColumn: 'name',
    inventorySortDirection: 'asc',

    // Request filter state
    requestFlowFilter: 'all', // 'all', 'requisition', 'purchase'
    dashboardPeriod: 'month', // 'month' (resets 1st of month) or 'range' (bounded custom range)

    // UI state
    confirmCallback: null,
    notificationTimeout: null,
};

/**
 * Merges live Firestore tail docs with manually loaded older cursor pages,
 * keeping live versions authoritative and preserving chronological order.
 */
export function mergePaginatedCache(liveRows = [], olderRows = []) {
    if (!olderRows || olderRows.length === 0) return [...liveRows];
    const seen = new Set();
    const merged = [];
    for (const row of liveRows) {
        if (row && row.id && !seen.has(row.id)) {
            seen.add(row.id);
            merged.push(row);
        }
    }
    for (const row of olderRows) {
        if (row && row.id && !seen.has(row.id)) {
            seen.add(row.id);
            merged.push(row);
        }
    }
    return merged;
}

/**
 * Combines active live queue, current month dashboard slice, and user-queried Date Range slices
 * into a deduplicated lookup array (keeping the freshest active version on ID collisions).
 */
export function rebuildMergedRequestsCache(s = state) {
    const sets = [
        s.activeRequestsCache || [],
        s.unpaidCreditsCache || [],
        s.legacyCreditsCache || [],
        s.monthRequestsCache || [],
        s.myRequestsRangeCache || [],
        s.reportsRangeCache || [],
        s.dashboardRangeCache || []
    ];
    const seen = new Set();
    const merged = [];
    for (const list of sets) {
        for (const row of list) {
            if (row && row.id && !seen.has(row.id)) {
                seen.add(row.id);
                merged.push(row);
            }
        }
    }
    return merged;
}

/**
 * Updates a request record across all loaded in-memory caches immediately after a write
 * (useful when status moves out of ACTIVE_WORKFLOW_STATUSES so Dashboard/Orders/Reports update without re-reading).
 */
export function patchRequestInCaches(reqId, patch = {}, s = state) {
    if (!reqId || !patch) return;
    const applyPatch = (arr) => {
        if (!Array.isArray(arr)) return;
        for (let i = 0; i < arr.length; i++) {
            if (arr[i] && arr[i].id === reqId) {
                arr[i] = { ...arr[i], ...patch };
            }
        }
    };
    applyPatch(s.activeRequestsCache);
    applyPatch(s.unpaidCreditsCache);
    applyPatch(s.legacyCreditsCache);
    applyPatch(s.monthRequestsCache);
    applyPatch(s.myRequestsRangeCache);
    applyPatch(s.reportsRangeCache);
    applyPatch(s.dashboardRangeCache);
    s.allRequestsCache = rebuildMergedRequestsCache(s);
}

export default state;
