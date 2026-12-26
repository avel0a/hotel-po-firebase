/**
 * Actions module — all data mutations (form submissions, CRUD, approve/reject).
 * Imports UI helpers for notifications/overlays but never does rendering.
 */

import state, { mergePaginatedCache, rebuildMergedRequestsCache, patchRequestInCaches } from './state.js?v=3.25.0';
import {
    firebaseConfig, ROLES, AVAILABLE_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, INVENTORY_ACCESS_PERMISSIONS,
    DEFAULT_UNIT_MULTIPLIERS, DEFAULT_HOTEL_SETTINGS, COMMITTED_STATUSES,
    SERVICE_CATEGORIES,
    DEFAULT_STORE_LOCATIONS, WASTE_REASONS, mergeInventoryBatches, computeWasteSummary, computeLocationStockAfterTransfer,
    needsMdSecondStageApproval, buildVerifyQrUrl,
    ACTIVE_WORKFLOW_STATUSES, SPARK_QUERY_LIMITS,
    getUnitConversionFactor, isPurchaseRequest, isServiceRequest, isExternalOrder, normalizeRole,
    isProtectedSystemRole, resolveActiveRoles, buildDepartmentRolesReplacement,
    safeCsvCell, formatMoney, roundQty, formatUnitLabel,
    computeRequestTotals, computeBudgetImpact, computePriceChangePct, computeMonthlyBudgetSpendMap,
    getEffectiveRequestCost, evaluatePriceAmendment,
    extractRequestVendors, isDepartmentDirectPurchase, computeReportAnalytics, buildExcelReportDataset, safeExcelText,
    DEFAULT_PAYMENT_TERM, normalizePaymentTerm,
    saveBlobFile, saveJsPdfDocument,
    isNotificationVisibleToUser, buildNotificationAudience, isUnitValidForStoreItem, getLockedStoreUnit, doesInventoryMatchDepartment,
    resolveRequestItemUnitPrice, isRequiredByDateValid, buildCancelRequestPayload,
    validateDateRangeBounds, getLocalDateIsoString,
    computePaymentDueDateIso, computePaymentSummary, computeWhtAmount, evaluateRfqCompliance, computeAssetLifetimeStats, isCreditPaymentTerm, findUnpaidCreditPOs, validateSafeAttachmentUrl,
    validateAttachmentFile, formatRequestNumber, getDisplayRequestRef,
    getVoucherPalette, isSafeLogoDataUrl, getDisplayVoucherCode, formatItemCode, computeGrnFinancials,
    ARCHIVABLE_STATUSES, isRequestArchivable, computeBudgetCarryoverAmount,
    computeReplenishmentSuggestions, buildEmailNotificationPayload,
    evaluatePoOrderLineVariance, resolveFactorToBaseUnit, resolvePoLineSelection,
    promoteApprovedAmendmentItems
} from './config.js?v=3.25.0';
import {
    signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut,
    sendPasswordResetEmail, initializeApp, deleteApp, getAuth,
    doc, collection, addDoc, setDoc, updateDoc, deleteDoc,
    query, where, orderBy, limit, startAfter, documentId, Timestamp,
    serverTimestamp, getDoc, getDocs, arrayUnion,
    runTransaction, writeBatch, increment
} from './firebase.js?v=3.25.0';
import {
    showLoadingOverlay, hideLoadingOverlay, showNotification,
    showSection, showConfirmModal, addRequestItemRow, updateTotalCost, handleItemRowNameChange,
    hideItemModal, showUserModal, hideUserModal, hideIssueModal, hideReceiveModal,
    showIssueRequisitionModal, hideIssueRequisitionModal,
    showOrderPOModal, hideOrderPOModal,
    showReceiveGoodsModal, hideReceiveGoodsModal,
    showCompleteServiceModal, hideCompleteServiceModal,
    showRequestDetailsModal, hideRequestDetailsModal, renderReconciliationContent, computeStockReconciliation,
    hideRecordPaymentModal, hideReturnVendorModal, hideAttachmentsModal,
    hasPermission, hasAnyApprovalPermission, canUserViewAllRequests, canApproveRequest, getActiveDepartments, getActiveRoles, refreshRoleSelects, renderPermissionsMatrix, clearPermissionsDirtyState, updateUIVisibility, getFilteredReportRequests,
    findInventoryItem, getOpenReservedRequisitionQty, getHotelSettings, applyHotelBranding, syncReqTypeUI, syncReqDateMin,
    hasHotelWideStockVisibility, getScopedLowStockItems,
    renderDashboard, renderDashboardCharts, updateStats, renderMyRequests,
    renderApprovals, renderBudgets, applyReportFilters, populateReportFilters, renderStockMovements,
    updateSidebarBadges, renderStoreOperations, renderBackupSectionUI,
    renderAttachmentsConfigUI, renderEmailConfigUI, renderReplenishmentBanner, renderUnpaidCreditsBanner, renderServiceRenewalsBanner,
    renderRestorePreview, updateAdminBackupReminder,
    renderVendorsTable, showVendorModal, hideVendorModal,
    showStocktakeModal, hideStocktakeModal,
    getActiveServiceCategories, hideServiceItemModal,
    hideRfqModal, showAssetHistoryModal, renderAuditLogsTable,
    hideRsnModal, hideWasteModal, renderWasteSummary, hideTransferModal, showTransferHistoryModal
} from './ui.js?v=3.25.0';
import {
    BACKUP_COLLECTIONS, BACKUP_PLAIN_FORMAT,
    serializeFirestoreValue, deserializeFirestoreValue,
    encryptBackupPayload, decryptBackupPayload,
    isEncryptedBackupEnvelope, validateBackupDataset, sha256Hex,
    uploadEncryptedBackupToCloudinary, uploadAttachmentToCloudinary
} from './backup.js?v=3.25.0';

/** Internal sentinel error to abort transactions cleanly with user-facing validation feedback. */
class ValidationError extends Error {
    constructor(message) {
        super(message);
        this.name = 'ValidationError';
    }
}

/** Builds a standardized immutable stock movement ledger entry. */
function buildMovementEntry({
    itemId, itemName, category = 'General', type, quantity,
    previousStock, newStock, unitPrice = null, department = 'Store',
    recipient = '', supplier = '', deliveryNote = '', reason = ''
}) {
    const entry = {
        itemId,
        itemName,
        category,
        type,
        quantity: roundQty(quantity),
        previousStock: roundQty(previousStock),
        newStock: roundQty(newStock),
        department,
        recipient,
        reason,
        issuedBy: state.userId,
        issuedByEmail: state.auth?.currentUser?.email || 'Staff',
        timestamp: serverTimestamp()
    };
    if (unitPrice !== null && unitPrice !== undefined) entry.unitPrice = Number(unitPrice);
    if (supplier) entry.supplier = supplier;
    if (deliveryNote) entry.deliveryNote = deliveryNote;
    return entry;
}

/**
 * Resolves an inventory document reference before entering a Firestore transaction
 * (client Web SDK transactions only permit single-doc transaction.get, not queries).
 */
async function resolveInventoryDocRef(item) {
    const cached = findInventoryItem(item);
    if (cached && cached.id) {
        return doc(state.db, 'inventory', cached.id);
    }
    const q = query(collection(state.db, 'inventory'), where("name", "==", item.name));
    const snap = await getDocs(q);
    if (!snap.empty) {
        return doc(state.db, 'inventory', snap.docs[0].id);
    }
    return null;
}

// ============================================================================
// Authentication Actions
// ============================================================================

function friendlyAuthError(error) {
    const code = error?.code || '';
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
        return 'Incorrect email or password. Please check your credentials and try again.';
    }
    if (code === 'auth/user-disabled') {
        return 'This account has been disabled. Please contact your System Administrator.';
    }
    if (code === 'auth/too-many-requests') {
        return 'Too many failed attempts. Please wait a few minutes or reset your password.';
    }
    if (code === 'auth/invalid-email') {
        return 'Please enter a valid email address.';
    }
    return error?.message || 'Sign-in failed. Please try again.';
}

/**
 * Handles login form submission.
 */
export async function handleLogin(e) {
    e.preventDefault();
    const email = (document.getElementById('email')?.value || '').trim();
    const password = document.getElementById('password')?.value || '';
    showLoadingOverlay();
    try {
        await signInWithEmailAndPassword(state.auth, email, password);
    } catch (error) {
        showNotification(friendlyAuthError(error), true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Sends a self-service password reset email from the Login screen.
 */
export async function handleForgotPassword() {
    const emailInput = document.getElementById('email');
    const email = (emailInput?.value || '').trim();
    if (!email) {
        showNotification("Enter your email address above first, then click Forgot Password?", true);
        if (emailInput) emailInput.focus();
        return;
    }
    showLoadingOverlay();
    try {
        await sendPasswordResetEmail(state.auth, email);
        showNotification(`Password reset link sent to ${email} (check spam folder if not in inbox).`);
    } catch (error) {
        showNotification(friendlyAuthError(error), true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Handles logout.
 */
export async function handleLogout() {
    showLoadingOverlay();
    try {
        await signOut(state.auth);
        showNotification("Logged out successfully.");
    } catch (error) {
        console.error("Error logging out:", error);
        showNotification("Failed to log out.", true);
    } finally {
        hideLoadingOverlay();
    }
}

// ============================================================================
// User Management Actions
// ============================================================================

/**
 * Handles creation of a new user using a temporary secondary Firebase App.
 * This guarantees the current admin session is completely preserved with no prompts.
 */
export async function handleCreateUser(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_users')) {
        showNotification("You don't have permission to create users.", true);
        return;
    }
    const email = document.getElementById('new-user-email').value.trim();
    const password = document.getElementById('new-user-password').value;
    const role = document.getElementById('new-user-role').value;
    const department = document.getElementById('new-user-department').value;

    if (!email || !password || !role || !department) {
        showNotification("Please fill in all fields.", true);
        return;
    }
    if (password.length < 6) {
        showNotification("Password must be at least 6 characters long.", true);
        return;
    }

    showLoadingOverlay();
    let secondaryApp = null;
    try {
        const tempName = `SecondaryUserCreation_${Date.now()}`;
        secondaryApp = initializeApp(firebaseConfig, tempName);
        const secondaryAuth = getAuth(secondaryApp);
        const userCredential = await createUserWithEmailAndPassword(secondaryAuth, email, password);
        const newUser = userCredential.user;

        await setDoc(doc(state.db, 'users', newUser.uid), {
            email: newUser.email,
            role: role,
            department: department,
            status: 'Active',
            createdAt: serverTimestamp()
        });

        await signOut(secondaryAuth);
        showNotification(`User ${email} created successfully!`, false);
        e.target.reset();
    } catch (error) {
        console.error("Error creating user:", error);
        showNotification(error.message || "Failed to create user.", true);
    } finally {
        if (secondaryApp) {
            try { await deleteApp(secondaryApp); } catch (_) {}
        }
        hideLoadingOverlay();
    }
}

/**
 * Opens edit modal for a user.
 */
export function handleEditUser(userId) {
    if (!hasPermission(state.userRole, 'manage_users')) {
        showNotification("You don't have permission to edit users.", true);
        return;
    }
    const user = state.allUsersCache.find(u => u.id === userId);
    if (!user) {
        showNotification("User not found.", true);
        return;
    }
    showUserModal(user);
}

/**
 * Saves edits to user's role, department, and status.
 */
export async function handleSaveUserEdit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_users')) {
        showNotification("You don't have permission to edit users.", true);
        return;
    }
    const userId = document.getElementById('edit-user-id').value;
    const newRole = document.getElementById('edit-user-role').value;
    const newDept = document.getElementById('edit-user-department').value;
    const newStatus = document.getElementById('edit-user-status').value;

    if (!userId || !newRole || !newDept) {
        showNotification("All fields are required.", true);
        return;
    }

    showLoadingOverlay();
    try {
        await updateDoc(doc(state.db, 'users', userId), {
            role: newRole,
            department: newDept,
            status: newStatus
        });
        writeAuditLog({ action: 'USER_UPDATED', entityType: 'user', entityId: userId, summary: `Updated user ${userId}: role=${newRole}, dept=${newDept}, status=${newStatus}` });
        showNotification("User updated successfully!");
        hideUserModal();
    } catch (error) {
        console.error("Error updating user:", error);
        showNotification("Failed to update user.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Sends a password reset email to the specified user.
 */
export function handleResetUserPassword(userId, userEmail) {
    if (!hasPermission(state.userRole, 'manage_users')) {
        showNotification("You don't have permission to reset user passwords.", true);
        return;
    }
    showConfirmModal(`Send password reset email to ${userEmail}?`, async () => {
        showLoadingOverlay();
        try {
            await sendPasswordResetEmail(state.auth, userEmail);
            showNotification(`Password reset email sent to ${userEmail}`);
        } catch (error) {
            console.error("Error sending reset email:", error);
            showNotification(error.message || "Failed to send reset email.", true);
        } finally {
            hideLoadingOverlay();
        }
    });
}

/**
 * Revokes a staff user's access without deleting the document, preventing
 * self-registration resurrection on re-login and preserving report/audit history.
 */
export function handleDeleteUser(userId, userEmail) {
    if (!hasPermission(state.userRole, 'manage_users')) {
        showNotification("You don't have permission to delete users.", true);
        return;
    }
    if (userId === state.userId) {
        showNotification("You cannot delete your own administrator account.", true);
        return;
    }

    showConfirmModal(`Revoke access for ${userEmail}? They will be locked out immediately while preserving audit history.`, async () => {
        showLoadingOverlay();
        try {
            await updateDoc(doc(state.db, 'users', userId), {
                status: 'Deleted',
                deletedAt: serverTimestamp(),
                deletedBy: state.userId
            });
            writeAuditLog({ action: 'USER_REVOKED', entityType: 'user', entityId: userId, summary: `Revoked access for ${userEmail}` });
            showNotification(`User ${userEmail} access has been revoked.`);
        } catch (error) {
            console.error("Error revoking user:", error);
            showNotification("Failed to revoke user access.", true);
        } finally {
            hideLoadingOverlay();
        }
    });
}

// ============================================================================
// Notification Helper
// ============================================================================

/**
 * Emits an in-app notification document into Firestore for staff members.
 */
export async function createInAppNotification({ recipientRole = null, recipientRoles = null, recipientUserId = null, recipientDepartment = null, title, message, type = 'info', requestId = '', requestType = '', department = '' }) {
    try {
        const effectiveRole = recipientUserId ? null : recipientRole;
        const visibleTo = buildNotificationAudience({ recipientRole: effectiveRole, recipientRoles, recipientUserId });
        const payload = {
            recipientRole: effectiveRole,
            recipientUserId,
            visibleTo,
            title,
            message,
            type,
            requestId,
            requestType,
            department,
            readBy: [],
            createdAt: serverTimestamp()
        };
        if (recipientDepartment) payload.recipientDepartment = recipientDepartment;
        if (!recipientUserId && Array.isArray(recipientRoles) && recipientRoles.length > 0) {
            payload.recipientRoles = recipientRoles;
        }
        await addDoc(collection(state.db, 'notifications'), payload);
    } catch (e) {
        console.warn("Could not create notification:", e);
    }
}

// ============================================================================
// Purchase Request Actions
// ============================================================================

/**
 * Handles submission of a new purchase request.
 */
export async function handleRequestFormSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'create_request')) {
        showNotification("You don't have permission to submit purchase requests.", true);
        return;
    }
    const reqTypeInput = document.querySelector('input[name="req-type"]:checked');
    const submittedDept = document.getElementById('req-department').value || state.userDepartment || 'Other';
    const requestType = reqTypeInput ? reqTypeInput.value : (submittedDept === 'Store' || submittedDept === 'Purchasing' ? 'Purchase Order' : 'Requisition');
    const isService = requestType === 'Service Order' || requestType === 'service';
    const isRequisition = !isService && (requestType === 'Requisition' || requestType === 'requisition');
    const forDepartmentUse = (isRequisition || isService) ? true : Boolean(document.getElementById('req-for-dept-use')?.checked);
    const isRestockOrder = !isRequisition && !isService && !forDepartmentUse;
    const department = isRestockOrder ? 'Store' : submittedDept;

    const serviceCategory = isService ? (document.getElementById('req-service-category')?.value || 'Other Service Contract').trim() : '';
    const serviceType = isService ? (document.getElementById('req-service-type')?.value || 'Repair / Breakdown').trim() : '';
    const assetReference = isService ? (document.getElementById('req-asset-ref')?.value || '').trim() : '';
    const currentMileage = isService ? (document.getElementById('req-asset-mileage')?.value || '').trim() : '';
    const nextServiceDue = isService ? (document.getElementById('req-next-service-due')?.value || '').trim() : '';
    const inclusions = isService ? (document.getElementById('req-service-inclusions')?.value || '').trim() : '';
    const preferredVendorId = isService ? (document.getElementById('req-service-vendor-id')?.value || '').trim() : '';
    const preferredSupplier = isService ? (document.getElementById('req-service-vendor-name')?.value || '').trim() : '';
    const preferredPaymentTerms = isService ? (document.getElementById('req-service-payment-terms')?.value || '').trim() : '';
    if (isService && !assetReference) {
        showNotification("Please enter the Asset / Room / Plate / Account # for the service order.", true);
        document.getElementById('req-asset-ref')?.focus();
        return;
    }

    const items = Array.from(document.querySelectorAll('#items-container .item-row')).map(row => {
        const name = (row.querySelector('.item-name')?.value || '').trim();
        const specification = (row.querySelector('.item-spec')?.value || '').trim();
        const quantity = Number(row.querySelector('.item-quantity')?.value) || 0;
        const unitSel = row.querySelector('.item-unit')?.value || (isService ? 'Service' : 'Pcs');
        const customUnit = (row.querySelector('.item-unit-custom')?.value || '').trim();
        const matchedInv = isService ? null : findInventoryItem({ name }, { exactOnly: true });
        const storeUnit = isService ? null : getLockedStoreUnit(matchedInv);
        const unit = storeUnit || (unitSel === '__other__' ? (customUnit || 'Unit') : unitSel);
        const submittedUnitRaw = unitSel === '__other__' ? (customUnit || 'Unit') : unitSel;
        const priceUnknown = !isRequisition && row.dataset.priceUnknown === 'true';
        const price = priceUnknown ? 0 : (Number(row.querySelector('.item-price')?.value) || 0);
        const baseUnit = storeUnit || unit;
        const packageSize = isService ? 1 : (Number(matchedInv?.packageSize || row.dataset.packageSize) || 1);
        const conversionFactor = 1;
        const baseQuantity = roundQty(quantity);

        return {
            itemId: matchedInv?.id || null,
            itemCode: formatItemCode(matchedInv, null) === '—' ? '' : formatItemCode(matchedInv, null),
            name: matchedInv ? matchedInv.name : name,
            specification,
            quantity,
            unit,
            _submittedUnitRaw: submittedUnitRaw,
            price,
            estimatedPrice: priceUnknown ? null : price,
            priceUnknown,
            baseUnit,
            packageSize,
            conversionFactor,
            baseQuantity,
            issuedQuantity: 0,
            receivedQuantity: 0
        };
    }).filter(item => item.name && item.quantity > 0);

    if (items.length === 0) {
        showNotification("Please add at least one item with a valid name and quantity.", true);
        return;
    }

    const priority = document.getElementById('req-priority').value;
    const requiredBy = document.getElementById('req-date').value;
    const purpose = (document.getElementById('req-purpose')?.value || '').trim();
    const notes = document.getElementById('req-notes').value.trim();
    const cfg = getHotelSettings();
    const defaultVatPct = Number(cfg.defaultTaxRate) > 0 ? Number(cfg.defaultTaxRate) : 15;
    const addVatMarked = !isRequisition && Boolean(document.getElementById('req-add-vat-checkbox')?.checked);
    const taxRate = isRequisition
        ? 0
        : (addVatMarked ? Math.max(0, Math.min(100, parseFloat(document.getElementById('req-tax-rate')?.value) || defaultVatPct)) : defaultVatPct);
    const taxIncluded = Boolean(!isRequisition && !addVatMarked);
    const discountAmount = isRequisition ? 0 : (parseFloat(document.getElementById('req-discount')?.value) || 0);

    if (!department || !priority || !requiredBy) {
        showNotification("Please fill in all required request details.", true);
        return;
    }
    if (!isRequiredByDateValid(requiredBy)) {
        syncReqDateMin();
        const reqDateEl = document.getElementById('req-date');
        if (reqDateEl) reqDateEl.focus();
        showNotification("Required By Date cannot be a previous date. Please select today or a future date.", true);
        return;
    }

    // Validate exact Store units and live Store stock (skipped entirely for Service / Maintenance orders)
    const liveInvById = new Map();
    if (!isService) {
        for (const item of items) {
            const cachedMatch = findInventoryItem(item, { exactOnly: true });
            if (cachedMatch?.id && !liveInvById.has(cachedMatch.id)) {
                try {
                    const liveSnap = await getDoc(doc(state.db, 'inventory', cachedMatch.id));
                    liveInvById.set(cachedMatch.id, liveSnap.exists() ? { id: liveSnap.id, ...liveSnap.data() } : cachedMatch);
                } catch (_) {
                    liveInvById.set(cachedMatch.id, cachedMatch);
                }
            }
        }
    }

    const totalByInvId = new Map();
    if (!isService) {
        for (const item of items) {
            const invItem = (item.itemId && liveInvById.get(item.itemId)) || findInventoryItem(item, { exactOnly: true });
            if (invItem && getLockedStoreUnit(invItem) && !isUnitValidForStoreItem(item._submittedUnitRaw, invItem)) {
                showNotification(`"${invItem.name}" is stored in Store using unit "${invItem.unit}". You cannot request it in "${item._submittedUnitRaw}".`, true);
                return;
            }
            if (isRequisition) {
                if (!invItem) {
                    showNotification(`Cannot submit Requisition: "${item.name}" is not in hotel store inventory. Please select an exact Store item or submit a Purchase Order instead.`, true);
                    return;
                }
                const currentStock = Number(invItem.stock || 0);
                if (currentStock <= 0) {
                    showNotification(`Cannot submit Requisition: "${invItem.name}" is currently Out of Stock in store (0 ${invItem.unit || 'units'} available). Please submit a Purchase Order instead.`, true);
                    return;
                }
                const reqQty = roundQty(item.baseQuantity || item.quantity || 0);
                const nextCumulative = roundQty((totalByInvId.get(invItem.id) || 0) + reqQty);
                totalByInvId.set(invItem.id, nextCumulative);
                const openReserved = getOpenReservedRequisitionQty(invItem);
                if (nextCumulative > currentStock + 0.0001) {
                    showNotification(`Cannot request ${nextCumulative} ${invItem.unit || 'units'} of "${invItem.name}": only ${currentStock} ${invItem.unit || 'units'} available in store. Reduce quantity or submit a Purchase Order.`, true);
                    return;
                }
                if (openReserved > 0 && (nextCumulative + openReserved) > currentStock + 0.0001) {
                    const unreserved = Math.max(0, roundQty(currentStock - openReserved));
                    showNotification(`Cannot request ${nextCumulative} ${invItem.unit || 'units'} of "${invItem.name}": ${openReserved} ${invItem.unit || 'units'} already pending/approved for issue, leaving only ${unreserved} of ${currentStock} available.`, true);
                    return;
                }
            }
        }
    }

    const sanitizedItems = items.map(({ _submittedUnitRaw, ...clean }) => {
        const invItem = isService ? null : ((clean.itemId && liveInvById.get(clean.itemId)) || findInventoryItem(clean, { exactOnly: true }));
        const itemPriceUnknown = isRequisition ? false : Boolean(clean.priceUnknown);
        const authoritativePrice = resolveRequestItemUnitPrice({
            submittedPrice: clean.price,
            invItem,
            isRequisition,
            priceUnknown: itemPriceUnknown
        });
        return {
            ...clean,
            itemId: invItem?.id || clean.itemId || null,
            itemCode: clean.itemCode || (formatItemCode(invItem, null) === '—' ? '' : formatItemCode(invItem, null)),
            name: invItem?.name || clean.name,
            specification: clean.specification || '',
            price: authoritativePrice,
            estimatedPrice: itemPriceUnknown ? null : authoritativePrice,
            priceUnknown: itemPriceUnknown
        };
    });

    const totals = computeRequestTotals({ items: sanitizedItems, taxRate, discountAmount, taxIncluded });
    const unquotedItemCount = sanitizedItems.filter(i => i.priceUnknown).length;
    const hasUnquotedItems = !isRequisition && unquotedItemCount > 0;

    const newRequest = {
        requestType,
        forDepartmentUse,
        isRestockOrder,
        requestedByDepartment: state.userDepartment || submittedDept,
        department, priority, requiredBy, purpose, notes, items: sanitizedItems,
        ...(isService ? {
            serviceCategory, serviceType, assetReference, currentMileage, nextServiceDue, inclusions,
            ...(preferredVendorId ? { vendorId: preferredVendorId } : {}),
            ...(preferredSupplier ? { supplier: preferredSupplier } : {}),
            ...(preferredPaymentTerms ? { paymentTerms: preferredPaymentTerms } : {})
        } : {}),
        hasUnquotedItems,
        unquotedItemCount,
        subtotalCost: totals.subtotal,
        discountAmount: totals.discountAmount,
        taxRate: totals.taxRate,
        taxIncluded: totals.taxIncluded,
        taxLabel: cfg.taxLabel || 'VAT',
        taxAmount: totals.taxAmount,
        totalCost: totals.totalCost,
        status: 'Pending',
        createdAt: serverTimestamp(),
        createdBy: state.userId,
        createdByEmail: state.auth.currentUser.email
    };

    const curr = cfg.currency;
    const costNotifyLabel = (hasUnquotedItems && totals.totalCost <= 0)
        ? `Quote TBD (${unquotedItemCount} unpriced item${unquotedItemCount === 1 ? '' : 's'})`
        : `${formatMoney(totals.totalCost, curr)}${hasUnquotedItems ? ` + ${unquotedItemCount} TBD` : ''}`;

    showLoadingOverlay();
    try {
        const seqType = isService ? 'service' : (requestType === 'Purchase Order' || requestType === 'purchase');
        const isExt = isService || Boolean(seqType);
        const { docRef, requestNumber } = await createRequestWithSequentialNumber(newRequest, seqType);
        const optimisticRecord = { id: docRef.id, ...newRequest, requestNumber, createdAt: Timestamp.fromDate(new Date()) };
        state.monthRequestsCache = [optimisticRecord, ...(state.monthRequestsCache || []).filter(r => r.id !== docRef.id)];
        const todayIso = getLocalDateIsoString();
        if (state.myRequestsRangeLoaded && state.myRequestsRangeFrom && state.myRequestsRangeTo && todayIso >= state.myRequestsRangeFrom && todayIso <= state.myRequestsRangeTo) {
            state.myRequestsRangeCache = [optimisticRecord, ...(state.myRequestsRangeCache || []).filter(r => r.id !== docRef.id)];
        }
        state.allRequestsCache = rebuildMergedRequestsCache(state);
        renderServiceRenewalsBanner(state.allRequestsCache);
        showNotification(`${isService ? 'Service Order' : 'Request'} ${requestNumber} submitted successfully!`);

        // Emit notification to eligible approvers (PO/Service -> GM; Store Requisition -> Finance Manager & GM)
        const notifTitle = isService
            ? `New Service Order ${requestNumber}`
            : (isExt ? `New Purchase Order ${requestNumber}` : `New Store Requisition ${requestNumber}`);
        const notifMsg = isService
            ? `${department} submitted ${requestNumber} (${serviceCategory} — ${assetReference}, Est.: ${costNotifyLabel}). Awaiting GM approval.`
            : (isExt
                ? `${department} (${state.auth.currentUser?.email || 'Staff'}) submitted ${requestNumber} for ${items.length} item(s) (${costNotifyLabel}). Awaiting GM approval.`
                : `${department} (${state.auth.currentUser?.email || 'Staff'}) requested ${items.length} store item(s) (${requestNumber}, Est.: ${costNotifyLabel}). Ready for Finance / GM approval.`);
        await createInAppNotification(isExt ? {
            recipientRole: 'General Manager',
            title: notifTitle,
            message: notifMsg,
            type: 'new_request',
            requestId: docRef.id,
            requestType: requestType,
            department: department
        } : {
            recipientRole: 'Finance Manager',
            recipientRoles: ['Finance Manager', 'General Manager'],
            title: notifTitle,
            message: notifMsg,
            type: 'new_request',
            requestId: docRef.id,
            requestType: requestType,
            department: department
        });
        // Optional non-blocking EmailJS alert (Spark-compatible)
        const targetEmail = isExt
            ? (state.emailConfig?.gmEmail || '')
            : (state.emailConfig?.financeEmail || state.emailConfig?.gmEmail || '');
        if (targetEmail) {
            sendEmailNotificationIfEnabled({
                toEmail: targetEmail,
                subject: `${cfg.hotelName} — ${notifTitle}`,
                message: notifMsg,
                requestRef: requestNumber
            });
        }

        showSection('dashboard');
        e.target.reset();
        document.getElementById('items-container').innerHTML = '';
        addRequestItemRow();
        syncReqDateMin();
        syncReqTypeUI();
    } catch (error) {
        console.error("Error adding request: ", error);
        showNotification("Failed to submit request.", true);
    } finally {
        hideLoadingOverlay();
    }
}

function buildItemApprovalPayload(reqData, itemDecisions, approverRole) {
    const origItems = Array.isArray(reqData?.items) ? reqData.items : [];
    if (!Array.isArray(itemDecisions) || itemDecisions.length === 0 || origItems.length === 0) {
        return { hasPartialRejection: false };
    }
    const decisionByIdx = new Map(itemDecisions.map(d => [d.index, d]));
    const keptItems = [];
    const newlyRejected = [];
    origItems.forEach((item, idx) => {
        const dec = decisionByIdx.get(idx);
        if (dec && !dec.approved) {
            newlyRejected.push({
                ...item,
                rejected: true,
                rejectedReason: (dec.reason || '').trim(),
                rejectedByRole: approverRole,
                rejectedAt: new Date().toISOString()
            });
        } else {
            keptItems.push(item);
        }
    });
    if (newlyRejected.length === 0) {
        return { hasPartialRejection: false };
    }
    const taxRate = isExternalOrder(reqData) ? Number(reqData.taxRate || 0) : 0;
    const taxIncluded = isExternalOrder(reqData) ? Boolean(reqData.taxIncluded) : false;
    const discountAmount = isExternalOrder(reqData) ? Number(reqData.discountAmount || 0) : 0;
    const totals = computeRequestTotals({ items: keptItems, taxRate, discountAmount, taxIncluded });
    const existingRejected = Array.isArray(reqData.rejectedItems) ? reqData.rejectedItems : [];
    const unquotedCount = keptItems.filter(it => Boolean(it.priceUnknown) && !(Number(it.price) > 0)).length;
    return {
        hasPartialRejection: true,
        keptItems,
        newlyRejected,
        allRejectedItems: [...existingRejected, ...newlyRejected],
        totals,
        hasUnquotedItems: unquotedCount > 0,
        unquotedCount
    };
}

/**
 * Updates request status (Approve / Reject) with optional approval notes, item-level pin-out/rejections, and budget overrun confirmation.
 */
export async function updateRequestStatus(id, newStatus, approvalNotes = '', { skipBudgetConfirm = false, itemDecisions = null } = {}) {
    const cachedReq = (state.allRequestsCache || []).find(r => r.id === id);
    if (cachedReq && !canApproveRequest(state.userRole, cachedReq)) {
        const msg = isExternalOrder(cachedReq)
            ? `${isServiceRequest(cachedReq) ? 'Service Orders' : 'Purchase Orders'} must be approved by the General Manager (or System Administrator).`
            : "You don't have permission to approve Store Requisitions.";
        showNotification(msg, true);
        return;
    }
    if (!cachedReq && !hasAnyApprovalPermission(state.userRole)) {
        showNotification("You don't have permission to approve or reject requests.", true);
        return;
    }

    const approverRole = normalizeRole(state.userRole);
    const previewSplit = newStatus === 'Approved' && cachedReq
        ? buildItemApprovalPayload(cachedReq, itemDecisions, approverRole)
        : { hasPartialRejection: false };

    if (newStatus === 'Approved' && previewSplit.hasPartialRejection && previewSplit.keptItems.length === 0) {
        showNotification("At least 1 item must remain selected to approve. Use Reject to decline the whole request.", true);
        return;
    }

    if (newStatus === 'Approved' && !skipBudgetConfirm && cachedReq) {
        const budgetReq = previewSplit.hasPartialRejection
            ? { ...cachedReq, items: previewSplit.keptItems, totalCost: previewSplit.totals.totalCost, actualTotalCost: null }
            : cachedReq;
        const impact = computeBudgetImpact({
            req: budgetReq,
            budgets: state.budgetsCache,
            requests: state.allRequestsCache,
            hotelSettings: getHotelSettings()
        });
        if (impact.hasBudget && impact.wouldExceed) {
            const curr = getHotelSettings().currency;
            showConfirmModal(
                `Budget Overrun Alert: Approving this ${cachedReq.department} request exceeds the ${impact.period} budget by ${formatMoney(impact.exceededBy, curr)}. Proceed with executive approval anyway?`,
                () => updateRequestStatus(id, newStatus, approvalNotes, { skipBudgetConfirm: true, itemDecisions })
            );
            return;
        }
    }

    showLoadingOverlay();
    try {
        const reqDocRef = doc(state.db, 'requests', id);
        const reqSnap = await getDoc(reqDocRef);
        const reqData = reqSnap.exists() ? reqSnap.data() : (cachedReq || {});
        if (!canApproveRequest(state.userRole, reqData)) {
            showNotification("You don't have permission to approve this request type.", true);
            return;
        }

        const wasAmendment = reqData.status === 'Amendment Pending';
        const approverEmail = state.auth?.currentUser?.email || approverRole;
        const split = newStatus === 'Approved'
            ? buildItemApprovalPayload(reqData, itemDecisions, approverRole)
            : { hasPartialRejection: false };

        if (newStatus === 'Approved' && split.hasPartialRejection && split.keptItems.length === 0) {
            showNotification("At least 1 item must remain selected to approve.", true);
            return;
        }

        if (newStatus === 'Approved' && !isExternalOrder(reqData)) {
            const approvedItemsList = split.hasPartialRejection ? split.keptItems : (reqData.items || []);
            const reqByInv = new Map();
            for (const it of approvedItemsList) {
                const invMatch = findInventoryItem(it, { exactOnly: false });
                if (!invMatch?.id) continue;
                const liveSnap = await getDoc(doc(state.db, 'inventory', invMatch.id));
                const liveData = liveSnap.exists() ? { id: liveSnap.id, ...liveSnap.data() } : invMatch;
                const factor = Number(it.conversionFactor) || getUnitConversionFactor(it.unit, liveData.unit, liveData.packageSize);
                const reqBase = roundQty(Number(it.quantity || 0) * factor);
                const prevEntry = reqByInv.get(liveData.id) || { inv: liveData, qty: 0 };
                prevEntry.qty = roundQty(prevEntry.qty + reqBase);
                reqByInv.set(liveData.id, prevEntry);
            }
            for (const { inv, qty } of reqByInv.values()) {
                const liveStock = Number(inv.stock || 0);
                if (qty > liveStock + 0.0001) {
                    showNotification(`Cannot approve Requisition: "${inv.name}" needs ${qty} ${inv.unit || 'units'} but only ${liveStock} in Store right now. Pin out/reject unavailable items first.`, true);
                    return;
                }
            }
        }

        const isPO = isPurchaseRequest(reqData);
        const isSvc = isServiceRequest(reqData);
        const isExt = isPO || isSvc;
        const wasMdPending = reqData.status === 'MD Approval Pending';
        const tier1Limit = Number(getHotelSettings().approvalTier1Max || 0);
        const effectiveCheckReq = { ...reqData, totalCost: split.hasPartialRejection ? split.totals.totalCost : Number(reqData.totalCost ?? 0) };
        const escalateToMd = Boolean(
            newStatus === 'Approved' &&
            !wasMdPending &&
            approverRole !== 'System Administrator' &&
            needsMdSecondStageApproval(effectiveCheckReq, tier1Limit)
        );
        const readyToOrderDirectly = Boolean(
            !escalateToMd &&
            (wasAmendment || wasMdPending) &&
            newStatus === 'Approved' &&
            isExt &&
            String(reqData.supplier || '').trim() &&
            String(reqData.expectedDeliveryDate || '').trim()
        );
        const finalStatus = escalateToMd ? 'MD Approval Pending' : (readyToOrderDirectly ? 'Ordered' : newStatus);
        const baseItems = split.hasPartialRejection ? split.keptItems : (reqData.items || []);
        const finalItems = (wasAmendment && newStatus === 'Approved')
            ? promoteApprovedAmendmentItems(baseItems)
            : baseItems;
        const userEmail = approverEmail;
        const isCreditOrder = isExt && (Boolean(reqData.isCreditPurchase) || isCreditPaymentTerm(reqData.paymentTerms));
        const estDueDate = computePaymentDueDateIso(new Date(), reqData.paymentTerms);

        const updateData = {
            status: finalStatus,
            items: finalItems,
            subtotalCost: split.hasPartialRejection ? split.totals.subtotal : Number(reqData.subtotalCost ?? reqData.totalCost ?? 0),
            taxAmount: split.hasPartialRejection ? split.totals.taxAmount : Number(reqData.taxAmount ?? 0),
            totalCost: split.hasPartialRejection ? split.totals.totalCost : Number(reqData.totalCost ?? 0),
            processedAt: serverTimestamp(),
            processedBy: state.userId || '',
            processedByEmail: userEmail,
            processedByRole: approverRole
        };
        if (split.hasPartialRejection) {
            updateData.rejectedItems = split.allRejectedItems;
            updateData.hasPartialItemRejection = true;
            updateData.hasUnquotedItems = split.hasUnquotedItems;
            updateData.unquotedItemCount = split.unquotedCount;
            if (isExt) {
                updateData.actualTotalCost = split.totals.totalCost;
                updateData.actualSubtotalCost = split.totals.subtotal;
                updateData.actualTaxAmount = split.totals.taxAmount;
            }
        }
        if (wasAmendment && newStatus === 'Approved') {
            updateData.amendmentApprovedAt = serverTimestamp();
            updateData.amendmentApprovedBy = userEmail;
            updateData.hasOverPurchase = false;
            updateData.overPurchaseSummary = '';
            updateData.hasUnitChange = false;
            updateData.unitChangeSummary = '';
            if (finalStatus === 'Ordered') {
                updateData.orderedAt = serverTimestamp();
                updateData.orderedBy = reqData.amendedBy || state.userId || '';
                updateData.orderedByEmail = reqData.amendedByEmail || userEmail;
                updateData.isCreditPurchase = isCreditOrder;
                updateData.paymentStatus = reqData.paymentStatus || 'Unpaid';
                updateData.paymentDueDate = reqData.paymentDueDate || estDueDate;
            }
        }
        if (escalateToMd) {
            updateData.gmApprovedByEmail = userEmail;
            updateData.gmApprovedAt = serverTimestamp();
        }
        if (wasMdPending && newStatus === 'Approved') {
            updateData.mdApprovedByEmail = userEmail;
            updateData.mdApprovedAt = serverTimestamp();
        }
        if (approvalNotes && approvalNotes.trim()) {
            updateData.approvalNotes = approvalNotes.trim();
        }
        await setDoc(reqDocRef, updateData, { merge: true });
        if (finalStatus === 'Ordered') {
            const vendorIdsToBump = [...new Set([
                reqData.vendorId,
                ...(Array.isArray(reqData.vendors) ? reqData.vendors.map(v => v.vendorId) : [])
            ].filter(Boolean))];
            for (const vid of vendorIdsToBump) {
                try {
                    await updateDoc(doc(state.db, 'vendors', vid), {
                        orderCount: increment(1),
                        lastOrderAt: serverTimestamp()
                    });
                } catch (_) {
                    // ignore optional vendor stats failure
                }
            }
        }
        patchRequestInCaches(id, { ...updateData, processedAt: new Date(), ...(finalStatus === 'Ordered' ? { orderedAt: new Date() } : {}) });
        if (finalStatus === 'Ordered' && isCreditOrder && Array.isArray(state.unpaidCreditsCache) && !state.unpaidCreditsCache.some(r => r.id === id)) {
            state.unpaidCreditsCache.push({ id, ...reqData, ...updateData, processedAt: new Date(), orderedAt: new Date() });
            state.allRequestsCache = rebuildMergedRequestsCache(state);
        }
        const searchVal = document.getElementById('my-requests-search')?.value || '';
        renderApprovals(state.allRequestsCache);
        updateSidebarBadges();
        renderDashboard(state.allRequestsCache);
        renderUnpaidCreditsBanner(state.allRequestsCache);
        renderVendorsTable(state.vendorsCache, document.getElementById('vendors-search')?.value || '');
        renderMyRequests(null, searchVal);
        renderBudgets(state.budgetsCache, state.allRequestsCache);
        updateStats(state.allRequestsCache, null);
        renderDashboardCharts(state.allRequestsCache);
        applyReportFilters();
        showNotification(split.hasPartialRejection
            ? (finalStatus === 'Ordered'
                ? `Approved & placed PO with ${split.keptItems.length} item(s); ${split.newlyRejected.length} item(s) rejected.`
                : `Approved ${split.keptItems.length} item(s); ${split.newlyRejected.length} item(s) rejected.`)
            : (finalStatus === 'Ordered'
                ? `Amendment approved & PO placed as Ordered! Storekeeper can receive upon delivery.`
                : (wasAmendment ? `Price amendment ${newStatus.toLowerCase()}.` : `Request has been ${newStatus.toLowerCase()}.`)));

        const rejectedSuffix = split.hasPartialRejection ? ` (${split.newlyRejected.length} item(s) pinned out/rejected by ${approverRole})` : '';

        if (finalStatus === 'Ordered') {
            await createInAppNotification({
                recipientRole: 'Storekeeper',
                title: isCreditOrder ? 'Credit PO Approved & Ordered' : 'PO Approved & Ordered',
                message: `Amended PO #${id.substring(0, 8)} (${reqData.supplier || 'Vendor'}) was approved by ${approverRole}${rejectedSuffix} and marked Ordered. Ready to receive upon arrival.`,
                type: 'ordered',
                requestId: id,
                requestType: 'purchase',
                department: 'Store'
            });
            await createInAppNotification({
                recipientRole: 'Purchasing',
                title: 'PO Amendment Approved & Placed as Ordered',
                message: `Over-purchase / quote amendment for PO #${id.substring(0, 8)} (${reqData.department || 'Hotel'}) was approved by ${approverRole}${rejectedSuffix} and moved straight to Ordered (no need to re-submit).`,
                type: 'approved',
                requestId: id,
                requestType: 'purchase',
                department: reqData.department || 'Store'
            });
            if (isCreditOrder) {
                await createInAppNotification({
                    recipientRole: 'General Manager',
                    recipientRoles: ['General Manager', 'Finance Manager'],
                    title: `Credit PO Ordered (${getDisplayRequestRef({ id, ...reqData })})`,
                    message: `Approved credit PO ${getDisplayRequestRef({ id, ...reqData })} (${normalizePaymentTerm(reqData.paymentTerms)}, Due ${estDueDate}) with ${reqData.supplier || 'Vendor'} is now Ordered.`,
                    type: 'credit_alert',
                    requestId: id,
                    requestType: 'purchase',
                    department: reqData.department || 'Store'
                });
            }
            if (reqData.createdBy) {
                await createInAppNotification({
                    recipientRole: null,
                    recipientUserId: reqData.createdBy,
                    title: `Your ${reqData.department || ''} PO Amendment Was Approved & Ordered`,
                    message: `Your PO #${id.substring(0, 8)} was approved by ${approverRole}${rejectedSuffix} and moved straight to Ordered.${approvalNotes ? ' Notes: ' + approvalNotes : ''}`,
                    type: 'approved',
                    requestId: id,
                    requestType: 'purchase',
                    department: reqData.department || ''
                });
            }
        } else if (newStatus === 'Approved') {
            if (isExt) {
                // Flow B PO / Flow C Service Order -> Notify Purchasing Team to assign vendor & place order
                await createInAppNotification({
                    recipientRole: 'Purchasing',
                    title: wasAmendment ? `${isSvc ? 'Service Order' : 'PO'} Price Amendment Approved` : `${isSvc ? 'Service Order' : 'Purchase Order'} Approved`,
                    message: wasAmendment
                        ? `Price amendment for ${getDisplayRequestRef({ id, ...reqData })} (${reqData.department || 'Hotel'}) was approved by ${approverRole}${rejectedSuffix}. Open Place Order to finalize with supplier.`
                        : `${getDisplayRequestRef({ id, ...reqData })} for ${reqData.department || 'Hotel'} approved by ${approverRole}${rejectedSuffix}. Ready to place order with ${isSvc ? 'service provider' : 'vendor(s)'}.`,
                    type: 'approved',
                    requestId: id,
                    requestType: isSvc ? 'service' : 'purchase',
                    department: reqData.department || 'Store'
                });
            } else {
                // Flow A: Department Requisition -> Notify Storekeeper to issue items
                await createInAppNotification({
                    recipientRole: 'Storekeeper',
                    title: 'Store Requisition Approved',
                    message: `Requisition #${id.substring(0, 8)} for ${reqData.department || 'Department'} approved by ${approverRole}${rejectedSuffix}. Ready to issue goods to staff.`,
                    type: 'approved',
                    requestId: id,
                    requestType: 'requisition',
                    department: reqData.department || 'Store'
                });
            }

            // Notify original requester (personal only — recipientRole: null so other staff never see it)
            if (reqData.createdBy) {
                await createInAppNotification({
                    recipientRole: null,
                    recipientUserId: reqData.createdBy,
                    title: `Your ${reqData.department || ''} ${wasAmendment ? 'PO Amendment' : 'Request'} Was Approved`,
                    message: `Your request #${id.substring(0, 8)} was approved by ${approverRole}${rejectedSuffix}.${approvalNotes ? ' Notes: ' + approvalNotes : ''}`,
                    type: 'approved',
                    requestId: id,
                    requestType: reqData.requestType || 'requisition',
                    department: reqData.department || ''
                });
            }
        } else if (newStatus === 'Rejected') {
            if (reqData.createdBy) {
                await createInAppNotification({
                    recipientRole: null,
                    recipientUserId: reqData.createdBy,
                    title: `Your ${reqData.department || ''} Request Was Rejected`,
                    message: `Your request #${id.substring(0, 8)} was rejected by ${approverRole}.${approvalNotes ? ' Reason: ' + approvalNotes : ''}`,
                    type: 'rejected',
                    requestId: id,
                    requestType: reqData.requestType || 'requisition',
                    department: reqData.department || ''
                });
            }
        }
    } catch (error) {
        console.error(`Error updating request to ${newStatus}:`, error);
        showNotification("Failed to update status.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Allows the original requester (or GM/Admin) to withdraw a Pending request or cancel a Qty Consent Pending PO.
 */
export function handleCancelPendingRequest(reqId) {
    const req = (state.allRequestsCache || []).find(r => r.id === reqId);
    if (!req || !['Pending', 'Qty Consent Pending'].includes(req.status)) {
        showNotification("Only Pending or Qty Consent Pending requests can be cancelled.", true);
        return;
    }
    const isOwnerOrApprover = req.createdBy === state.userId || hasPermission(state.userRole, 'cancel_any_request');
    if (!isOwnerOrApprover) {
        showNotification("You don't have permission to cancel this request.", true);
        return;
    }

    const wasQtyConsent = req.status === 'Qty Consent Pending';
    showConfirmModal(
        wasQtyConsent
            ? `Cancel PO #${reqId.substring(0, 8)} instead of accepting the reduced qty (${req.shortageSummary || 'partial qty'})?`
            : `Cancel pending request #${reqId.substring(0, 8)}?`,
        async () => {
            showLoadingOverlay();
            try {
                const cancelPayload = buildCancelRequestPayload({
                    status: req.status,
                    userId: state.userId,
                    userEmail: state.auth?.currentUser?.email || normalizeRole(state.userRole),
                    nowToken: serverTimestamp()
                });
                await setDoc(doc(state.db, 'requests', reqId), cancelPayload, { merge: true });
                patchRequestInCaches(reqId, { ...cancelPayload, cancelledAt: new Date() });
                renderApprovals(state.allRequestsCache);
                updateSidebarBadges();
                renderDashboard(state.allRequestsCache);
                renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
                updateStats(state.allRequestsCache, null);
                renderDashboardCharts(state.allRequestsCache);
                applyReportFilters();
                if (wasQtyConsent) {
                    await createInAppNotification({
                        recipientRole: 'Purchasing',
                        recipientRoles: ['Purchasing', 'General Manager', 'Finance Manager'],
                        title: 'Partial Purchase Cancelled by Department',
                        message: `${req.department || 'Department'} cancelled PO #${reqId.substring(0, 8)} rather than accepting reduced qty (${req.shortageSummary || ''}).`,
                        type: 'shortage_cancelled',
                        requestId: reqId,
                        requestType: 'purchase',
                        department: req.department || 'Store'
                    });
                }
                hideRequestDetailsModal();
                showNotification(wasQtyConsent ? "Purchase order cancelled." : "Pending request cancelled.");
            } catch (err) {
                console.error("Error cancelling request:", err);
                showNotification(
                    err?.code === 'permission-denied'
                        ? "You do not have permission to cancel this request or it was already processed."
                        : "Failed to cancel request.",
                    true
                );
            } finally {
                hideLoadingOverlay();
            }
        }
    );
}

/**
 * Legacy fallback: marks a request as received using an atomic Firestore transaction.
 * Strictly restricted to Storekeepers / System Administrators with manage_inventory permission.
 */
export async function markRequestAsReceived(requestId) {
    if (!hasPermission(state.userRole, 'receive_po_goods')) {
        showNotification("You don't have permission to receive purchase order goods.", true);
        return;
    }

    showLoadingOverlay();
    try {
        const requestDocRef = doc(state.db, 'requests', requestId);
        const preSnap = await getDoc(requestDocRef);
        if (!preSnap.exists()) {
            showNotification("Request not found.", true);
            return;
        }
        const preData = preSnap.data();
        const itemRefs = [];
        for (const item of (preData.items || [])) {
            itemRefs.push(await resolveInventoryDocRef(item));
        }

        const result = await runTransaction(state.db, async (transaction) => {
            const reqDoc = await transaction.get(requestDocRef);
            if (!reqDoc.exists()) throw new ValidationError("Request not found.");
            const requestData = reqDoc.data();
            if (requestData.received) throw new ValidationError("This request has already been marked as received.");

            const isRestockPO = isPurchaseRequest(requestData);
            const items = requestData.items || [];

            // Read phase: read all unique inventory docs
            const uniqueDocs = new Map();
            for (const ref of itemRefs) {
                if (ref && !uniqueDocs.has(ref.id)) {
                    uniqueDocs.set(ref.id, await transaction.get(ref));
                }
            }

            const runningStock = new Map();
            const invPayloads = new Map();
            uniqueDocs.forEach((snap, id) => {
                if (snap.exists()) {
                    const data = snap.data();
                    runningStock.set(id, Number(data.stock || 0));
                    invPayloads.set(id, data);
                }
            });

            const missingItems = [];
            const movements = [];
            for (let i = 0; i < items.length; i++) {
                const item = items[i];
                const ref = itemRefs[i];
                const snapData = ref ? invPayloads.get(ref.id) : null;
                if (!ref || !snapData) {
                    missingItems.push(item.name);
                    continue;
                }
                const currentStock = runningStock.get(ref.id) ?? 0;
                const quantity = roundQty(item.quantity);
                const newStock = isRestockPO
                    ? roundQty(currentStock + quantity)
                    : roundQty(Math.max(0, currentStock - quantity));

                runningStock.set(ref.id, newStock);
                movements.push(buildMovementEntry({
                    itemId: ref.id,
                    itemName: item.name,
                    category: snapData.category || 'General',
                    type: isRestockPO ? 'IN' : 'OUT',
                    quantity,
                    previousStock: currentStock,
                    newStock,
                    department: requestData.department || 'Store',
                    recipient: requestData.createdByEmail || state.auth?.currentUser?.email || 'Staff',
                    reason: isRestockPO
                        ? `Vendor PO Delivery Received (PO: #${requestId.substring(0, 8)})`
                        : `Issued to ${requestData.department || 'Department'} (Req: #${requestId.substring(0, 8)})`
                }));
            }

            // Write phase
            runningStock.forEach((stockVal, id) => {
                transaction.set(doc(state.db, 'inventory', id), { stock: stockVal }, { merge: true });
            });
            movements.forEach(m => {
                transaction.set(doc(collection(state.db, 'stock_movements')), m);
            });
            transaction.set(requestDocRef, {
                status: isRestockPO ? 'Received' : 'Issued',
                received: true,
                receivedAt: serverTimestamp(),
                receivedBy: state.userId,
                receivedByEmail: state.auth?.currentUser?.email || 'N/A'
            }, { merge: true });

            return { isRestockPO, department: requestData.department, missingItems };
        });

        result.missingItems.forEach(name => showNotification(`Note: "${name}" is not registered in inventory.`, true));
        showNotification(result.isRestockPO
            ? "PO items received into Store! Store stock levels increased."
            : `Requisition fulfilled! Items issued to ${result.department} (store stock decreased).`);
    } catch (error) {
        if (error instanceof ValidationError) {
            showNotification(error.message, true);
        } else {
            console.error("Error marking as received or updating inventory:", error);
            showNotification("Failed to update inventory status.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Flow B: Purchasing marks an approved PO as Ordered with supplier.
 * Separation of Duties: Only Purchasing or System Admin can place orders; NEVER edits inventory stock.
 */
export async function handleMarkAsOrdered(e) {
    e.preventDefault();
    const normRole = normalizeRole(state.userRole);
    const canOrder = hasPermission(state.userRole, 'place_purchase_orders');
    if (!canOrder) {
        showNotification("You don't have permission to place vendor purchase orders.", true);
        return;
    }

    const reqId = document.getElementById('order-po-id').value;
    const vendorId = (document.getElementById('order-po-vendor-id')?.value || '').trim();
    const supplier = document.getElementById('order-po-supplier').value.trim();
    const supplierTin = (document.getElementById('order-po-tin')?.value || '').trim();
    const paymentTerms = normalizePaymentTerm(document.getElementById('order-po-payment-terms')?.value);
    const orderRef = document.getElementById('order-po-ref').value.trim();
    const deliveryDate = document.getElementById('order-po-delivery-date').value;
    const deliveryTerms = (document.getElementById('order-po-delivery-terms')?.value || '').trim();
    const notes = document.getElementById('order-po-notes').value.trim();
    const amendReason = (document.getElementById('order-po-amend-reason')?.value || '').trim();
    const shortageReason = (document.getElementById('order-po-shortage-reason')?.value || '').trim();
    const taxRate = Math.max(0, Math.min(100, parseFloat(document.getElementById('order-po-tax-rate')?.value) || 0));
    const taxIncluded = Boolean(document.getElementById('order-po-tax-included')?.checked);
    const whtRate = Math.max(0, Math.min(100, parseFloat(document.getElementById('order-po-wht-rate')?.value) || 0));
    const discountAmount = Math.max(0, parseFloat(document.getElementById('order-po-discount')?.value) || 0);

    if (!reqId || !deliveryDate) {
        showNotification("Please provide an expected delivery date.", true);
        return;
    }

    showLoadingOverlay();
    try {
        const reqDocRef = doc(state.db, 'requests', reqId);
        const reqSnap = await getDoc(reqDocRef);
        if (!reqSnap.exists()) {
            showNotification("Purchase order record not found.", true);
            return;
        }
        const liveReq = { id: reqSnap.id, ...reqSnap.data() };
        if (liveReq.status !== 'Approved') {
            showNotification(`PO status is "${liveReq.status}" and cannot be ordered right now.`, true);
            return;
        }

        const boughtMap = {};
        document.querySelectorAll('#order-po-form .order-po-bought-cb').forEach(cb => {
            boughtMap[parseInt(cb.dataset.index, 10)] = Boolean(cb.checked);
        });

        const priceMap = {};
        document.querySelectorAll('#order-po-form .order-po-price-input').forEach(inp => {
            priceMap[parseInt(inp.dataset.index, 10)] = Math.max(0, parseFloat(inp.value) || 0);
        });

        const qtyMap = {};
        document.querySelectorAll('#order-po-form .order-po-qty-input').forEach(inp => {
            qtyMap[parseInt(inp.dataset.index, 10)] = Math.max(0, parseFloat(inp.value) || 0);
        });

        const unitMap = {};
        document.querySelectorAll('#order-po-form .order-po-unit-select').forEach(sel => {
            const idx = parseInt(sel.dataset.index, 10);
            const customInp = document.querySelector(`#order-po-form .order-po-unit-custom[data-index="${idx}"]`);
            if (sel.value === '__other__') {
                const customVal = (customInp?.value || '').trim();
                unitMap[idx] = customVal || '';
            } else {
                unitMap[idx] = sel.value || '';
            }
        });

        const factorMap = {};
        document.querySelectorAll('#order-po-form .order-po-factor-input').forEach(inp => {
            factorMap[parseInt(inp.dataset.index, 10)] = parseFloat(inp.value) || 1;
        });

        const factorUnitMap = {};
        document.querySelectorAll('#order-po-form .order-po-factor-unit-select').forEach(sel => {
            const idx = parseInt(sel.dataset.index, 10);
            const customInp = document.querySelector(`#order-po-form .order-po-factor-unit-custom[data-index="${idx}"]`);
            factorUnitMap[idx] = sel.value === '__other__' ? ((customInp?.value || '').trim() || '') : (sel.value || '');
        });

        const itemVendorMap = {};
        document.querySelectorAll('#order-po-form .order-po-item-vendor-select').forEach(sel => {
            const idx = parseInt(sel.dataset.index, 10);
            const customInp = document.querySelector(`#order-po-form .order-po-item-custom-vendor[data-index="${idx}"]`);
            if (sel.value === '__custom__') {
                itemVendorMap[idx] = { vendorId: '', supplier: (customInp?.value || '').trim() || supplier };
            } else if (sel.value) {
                const opt = sel.options[sel.selectedIndex];
                itemVendorMap[idx] = { vendorId: sel.value, supplier: (opt?.dataset?.name || '').trim() || supplier };
            } else {
                itemVendorMap[idx] = { vendorId, supplier };
            }
        });

        let hadUnquotedItems = false;
        let hasQtyShortage = false;
        let hasOverPurchase = false;
        let hasUnitChange = false;
        const shortageParts = [];
        const overPurchaseParts = [];
        const unitChangeParts = [];

        const updatedItems = [];
        const baselineScaledItems = [];
        for (let idx = 0; idx < (liveReq.items || []).length; idx++) {
            const item = liveReq.items[idx];
            const approvedQty = Number(item.quantity || 0);
            const isChecked = boughtMap[idx] !== undefined ? boughtMap[idx] : true;
            const origUnit = String(item.originalUnit || item.unit || 'Each').trim() || 'Each';
            const baseUnit = String(item.baseUnit || origUnit).trim() || origUnit;
            const purchaseUnit = (unitMap[idx] && unitMap[idx].trim()) ? unitMap[idx].trim() : origUnit;
            const rawOrderedQty = isChecked ? (qtyMap[idx] !== undefined ? qtyMap[idx] : approvedQty) : 0;
            const rawFactor = factorMap[idx] !== undefined ? factorMap[idx] : (Number(item.conversionFactor) || 1);
            const chosenFactorUnit = (factorUnitMap[idx] && factorUnitMap[idx].trim()) ? factorUnitMap[idx].trim() : baseUnit;

            if (isChecked && rawOrderedQty > 0.0001 && purchaseUnit.toLowerCase() !== baseUnit.toLowerCase() && (!Number.isFinite(rawFactor) || rawFactor <= 0)) {
                showNotification(`Enter a valid conversion factor (how many ${chosenFactorUnit} in 1 ${purchaseUnit}) for "${item.name}".`, true);
                return;
            }

            const selRes = resolvePoLineSelection({
                item,
                req: liveReq,
                isBought: isChecked,
                rawOrderedQty,
                purchaseUnit,
                rawFactor,
                factorUnit: chosenFactorUnit,
                quotedPrice: priceMap[idx] !== undefined ? priceMap[idx] : null
            });
            const { lineEval, resolvedConv, approvedBaseFactor } = selRes;

            const prevRequestedQty = Number(item.originalRequestedQuantity ?? approvedQty);
            const assignedVendor = itemVendorMap[idx] || { vendorId, supplier };
            const isNullEst = (item.priceUnknown || item.wasPriceUnknown) && (item.estimatedPrice === null || item.estimatedPrice === undefined);
            if (!selRes.notPurchased && !liveReq.amendmentApprovedAt && Boolean(item.priceUnknown)) {
                hadUnquotedItems = true;
            }
            if (selRes.notPurchased) {
                hasQtyShortage = true;
                shortageParts.push(`${item.name}: Not bought (0 of ${lineEval.approvedBaseQty} ${baseUnit})`);
            } else {
                if (lineEval.unitChanged) {
                    hasUnitChange = true;
                    const factorDesc = resolvedConv.converted
                        ? `${resolvedConv.factorValue} ${resolvedConv.factorUnit} (${lineEval.conversionFactor} ${baseUnit})`
                        : `${lineEval.conversionFactor} ${baseUnit}`;
                    unitChangeParts.push(`${item.name}: ${origUnit} → ${lineEval.purchaseUnit} (1=${factorDesc})`);
                }
                if (lineEval.isShortage) {
                    hasQtyShortage = true;
                    shortageParts.push(`${item.name}: ${lineEval.equivalentBaseQty} of ${lineEval.approvedBaseQty} ${baseUnit}`);
                } else if (lineEval.isOverPurchase) {
                    hasOverPurchase = true;
                    overPurchaseParts.push(`${item.name}: ${lineEval.equivalentBaseQty} vs ${lineEval.approvedBaseQty} ${baseUnit} (+${lineEval.deltaBaseQty})`);
                }
            }
            baselineScaledItems.push({
                ...item,
                quantity: lineEval.equivalentBaseQty,
                price: approvedBaseFactor > 0 ? (Number(item.price || 0) / approvedBaseFactor) : Number(item.price || 0)
            });
            updatedItems.push({
                ...item,
                originalRequestedQuantity: prevRequestedQty,
                originalUnit: origUnit,
                baseUnit,
                approvedBaseFactor,
                notPurchased: selRes.notPurchased,
                unit: selRes.notPurchased ? origUnit : lineEval.purchaseUnit,
                factorValue: resolvedConv.factorValue,
                factorUnit: resolvedConv.factorUnit,
                conversionFactor: lineEval.conversionFactor,
                quantity: selRes.notPurchased ? 0 : lineEval.orderedQty,
                equivalentBaseQuantity: selRes.notPurchased ? 0 : lineEval.equivalentBaseQty,
                unitChanged: selRes.notPurchased ? false : lineEval.unitChanged,
                overPurchased: selRes.notPurchased ? false : lineEval.isOverPurchase,
                estimatedPrice: isNullEst ? null : Number(item.estimatedPrice ?? item.price ?? 0),
                price: selRes.unitPrice,
                wasPriceUnknown: selRes.notPurchased ? Boolean(item.wasPriceUnknown) : Boolean(item.priceUnknown || item.wasPriceUnknown),
                priceUnknown: selRes.notPurchased ? Boolean(item.priceUnknown) : false,
                vendorId: selRes.notPurchased ? (item.vendorId || '') : (assignedVendor.vendorId || ''),
                supplier: selRes.notPurchased ? (item.supplier || '') : (assignedVendor.supplier || supplier)
            });
        }

        const boughtItems = updatedItems.filter(it => !it.notPurchased && Number(it.quantity || 0) > 0.0001);
        const totalOrderedUnits = boughtItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
        if (totalOrderedUnits <= 0.0001) {
            showNotification("Select at least one bought item with quantity greater than 0.", true);
            return;
        }
        if (hasQtyShortage && !shortageReason) {
            showNotification("Please enter the shortage / not-bought reason (e.g. out of stock or cash shortage).", true);
            document.getElementById('order-po-shortage-reason')?.focus();
            return;
        }

        const vendorsList = extractRequestVendors({ items: boughtItems, supplier, vendorId });
        const summarySupplier = vendorsList.length > 0
            ? vendorsList.map(v => v.name).join(', ')
            : supplier;

        if (!summarySupplier || boughtItems.some(it => !(it.supplier || '').trim())) {
            showNotification("Please assign a supplier/vendor (either Default Vendor or per-item vendor for every bought row).", true);
            return;
        }

        const totals = computeRequestTotals({ items: updatedItems, taxRate, discountAmount, taxIncluded });
        const cfg = getHotelSettings();
        const origEstimateTotal = Number(liveReq.estimatedTotalCost ?? liveReq.totalCost ?? 0);
        const approvedCeiling = Number(liveReq.totalCost || 0);
        const proportionalCeiling = hasQtyShortage
            ? computeRequestTotals({
                items: baselineScaledItems,
                taxRate,
                discountAmount,
                taxIncluded
            }).totalCost
            : approvedCeiling;

        const budgetImpact = computeBudgetImpact({
            req: { ...liveReq, totalCost: totals.totalCost, actualTotalCost: totals.totalCost },
            budgets: state.budgetsCache,
            requests: state.allRequestsCache,
            hotelSettings: cfg
        });
        const evalRes = evaluatePriceAmendment({
            originalTotal: proportionalCeiling,
            amendedTotal: totals.totalCost,
            tolerancePct: Number(cfg.priceAmendmentTolerancePct ?? 5),
            budgetImpact,
            hasUnquotedItems: hadUnquotedItems
        });

        const requiresGmApproval = evalRes.requiresReapproval || hasOverPurchase;

        if ((evalRes.isChanged || evalRes.hasFirstTimeQuotes || hasOverPurchase || hasUnitChange) && !amendReason) {
            showNotification(hasOverPurchase ? "Please enter the Over-Purchase / Unit Amendment reason before submitting." : "Please enter the Quote / Amendment Reference note before submitting.", true);
            document.getElementById('order-po-amend-reason')?.focus();
            return;
        }

        const userEmail = state.auth?.currentUser?.email || normRole;
        const shortageSummary = shortageParts.join(', ');
        const overPurchaseSummary = overPurchaseParts.join(', ');
        const unitChangeSummary = unitChangeParts.join(', ');
        const targetStatus = hasQtyShortage
            ? 'Qty Consent Pending'
            : (requiresGmApproval ? 'Amendment Pending' : 'Ordered');
        const existingAmendments = Array.isArray(liveReq.amendments) ? liveReq.amendments : [];
        const nextAmendments = (evalRes.isChanged || evalRes.hasFirstTimeQuotes || hasOverPurchase || hasUnitChange)
            ? [...existingAmendments, {
                at: new Date().toISOString(),
                byEmail: userEmail,
                byRole: normRole,
                fromTotal: Number(liveReq.totalCost || 0),
                toTotal: totals.totalCost,
                reason: amendReason
            }]
            : existingAmendments;

        const isCreditTerm = isCreditPaymentTerm(paymentTerms);
        const estimatedDueDate = computePaymentDueDateIso(new Date(), paymentTerms);
        const existingCredits = isCreditTerm
            ? findUnpaidCreditPOs(state.allRequestsCache, {
                excludeRequestId: reqId,
                vendorIds: [vendorId, ...vendorsList.map(v => v.vendorId)].filter(Boolean),
                vendorNames: [supplier, ...vendorsList.map(v => v.name)].filter(Boolean)
            })
            : null;

        const updateData = {
            status: targetStatus,
            vendorId: vendorId || (vendorsList[0]?.vendorId || ''),
            supplier: summarySupplier,
            vendors: vendorsList,
            supplierTin: supplierTin || '',
            paymentTerms: paymentTerms || DEFAULT_PAYMENT_TERM,
            isCreditPurchase: isCreditTerm,
            orderRef: orderRef || '',
            expectedDeliveryDate: deliveryDate,
            deliveryTerms: deliveryTerms || '',
            purchasingNotes: notes || '',
            items: updatedItems,
            hasUnquotedItems: false,
            hasOverPurchase,
            overPurchaseSummary,
            hasUnitChange,
            unitChangeSummary,
            subtotalCost: totals.subtotal,
            discountAmount: totals.discountAmount,
            taxRate: totals.taxRate,
            taxIncluded: totals.taxIncluded,
            taxAmount: totals.taxAmount,
            whtRate,
            whtAmount: computeWhtAmount(totals.totalCost, whtRate, { taxRate: totals.taxRate }),
            totalCost: totals.totalCost,
            estimatedSubtotalCost: liveReq.estimatedSubtotalCost ?? liveReq.subtotalCost ?? 0,
            estimatedDiscountAmount: liveReq.estimatedDiscountAmount ?? liveReq.discountAmount ?? 0,
            estimatedTaxAmount: liveReq.estimatedTaxAmount ?? liveReq.taxAmount ?? 0,
            estimatedTotalCost: origEstimateTotal,
            originalApprovedTotalCost: Number(liveReq.originalApprovedTotalCost ?? liveReq.totalCost ?? 0),
            originalSubtotalCost: Number(liveReq.originalSubtotalCost ?? liveReq.subtotalCost ?? 0),
            originalTaxAmount: Number(liveReq.originalTaxAmount ?? liveReq.taxAmount ?? 0),
            originalDiscountAmount: Number(liveReq.originalDiscountAmount ?? liveReq.discountAmount ?? 0),
            amendments: nextAmendments,
            ...(hasQtyShortage ? {
                shortagePending: true,
                shortageReason,
                shortageSummary,
                shortageProposedBy: state.userId || '',
                shortageProposedByEmail: userEmail,
                shortageProposedAt: serverTimestamp(),
                requiresPriceAmendmentAfterConsent: Boolean(requiresGmApproval),
                shortageConsentDecision: ''
            } : {
                shortagePending: false,
                requiresPriceAmendmentAfterConsent: false
            }),
            ...((evalRes.isChanged || evalRes.hasFirstTimeQuotes || hasOverPurchase || hasUnitChange) ? {
                priceAmended: true,
                amendmentReason: amendReason,
                amendedAt: serverTimestamp(),
                amendedBy: state.userId || '',
                amendedByEmail: userEmail,
                actualTotalCost: totals.totalCost
            } : {})
        };

        if (targetStatus === 'Ordered') {
            updateData.orderedAt = serverTimestamp();
            updateData.orderedBy = state.userId;
            updateData.orderedByEmail = userEmail;
            updateData.paymentStatus = liveReq.paymentStatus || 'Unpaid';
            updateData.paymentDueDate = liveReq.paymentDueDate || estimatedDueDate;
        }

        const commitOrder = async () => {
            showLoadingOverlay();
            try {
                await setDoc(reqDocRef, updateData, { merge: true });
                if (targetStatus === 'Ordered') {
                    const vendorIdsToBump = [...new Set([vendorId, ...vendorsList.map(v => v.vendorId)].filter(Boolean))];
                    for (const vid of vendorIdsToBump) {
                        try {
                            await updateDoc(doc(state.db, 'vendors', vid), {
                                orderCount: increment(1),
                                lastOrderAt: serverTimestamp()
                            });
                        } catch (_) {
                            // ignore optional vendor stats failure
                        }
                    }
                }
                hideOrderPOModal();
                patchRequestInCaches(reqId, { ...updateData, orderedAt: new Date() });
                if (targetStatus === 'Ordered' && Array.isArray(state.unpaidCreditsCache) && !state.unpaidCreditsCache.some(r => r.id === reqId)) {
                    state.unpaidCreditsCache.push({ ...liveReq, ...updateData, orderedAt: new Date() });
                    state.allRequestsCache = rebuildMergedRequestsCache(state);
                }
                renderApprovals(state.allRequestsCache);
                updateSidebarBadges();
                renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
                renderDashboard(state.allRequestsCache);
                renderUnpaidCreditsBanner(state.allRequestsCache);
                renderVendorsTable(state.vendorsCache, document.getElementById('vendors-search')?.value || '');
                updateStats(state.allRequestsCache, null);
                applyReportFilters();

                if (targetStatus === 'Qty Consent Pending') {
                    showNotification(`Shortage permission requested from ${liveReq.department || 'requester'} (${shortageSummary}). GM & Finance notified.`);
                    if (liveReq.createdBy) {
                        await createInAppNotification({
                            recipientRole: null,
                            recipientUserId: liveReq.createdBy,
                            title: 'Permission Needed: Cash / Stock Shortage',
                            message: `Only ${shortageSummary} can be purchased for PO #${reqId.substring(0, 8)} (${shortageReason}). Open My Requests to Accept reduced qty or Hold/Cancel.`,
                            type: 'shortage_consent',
                            requestId: reqId,
                            requestType: 'purchase',
                            department: liveReq.department || 'Hotel'
                        });
                    }
                    await createInAppNotification({
                        recipientRole: 'General Manager',
                        recipientRoles: ['General Manager', 'Finance Manager'],
                        title: `Partial Purchase Alert (${liveReq.department || 'PO'})`,
                        message: `Purchasing reported only ${shortageSummary} purchased for PO #${reqId.substring(0, 8)} due to "${shortageReason}". Waiting on requester consent.`,
                        type: 'shortage_alert',
                        requestId: reqId,
                        requestType: 'purchase',
                        department: liveReq.department || 'Hotel'
                    });
                } else if (targetStatus === 'Amendment Pending') {
                    const refLabel = getDisplayRequestRef(liveReq);
                    const msgNote = hasOverPurchase
                        ? `Over-purchase / unit change (${overPurchaseSummary}) submitted to General Manager for approval.`
                        : (hadUnquotedItems
                            ? `Vendor quote (${formatMoney(totals.totalCost, cfg.currency)}) for unpriced PO submitted to General Manager for sign-off.`
                            : `Quote change (+${evalRes.deltaPct}%) exceeds the ${evalRes.tolerancePct}% limit. Submitted to General Manager for approval.`);
                    showNotification(msgNote);
                    await createInAppNotification({
                        recipientRole: 'General Manager',
                        title: hasOverPurchase ? `Over-Purchase Approval Needed (${refLabel})` : (hadUnquotedItems ? 'PO Vendor Quote Approval Needed' : 'PO Price Amendment Approval Needed'),
                        message: `Purchasing updated ${refLabel} (${summarySupplier}) at ${formatMoney(totals.totalCost, cfg.currency)}${hasOverPurchase ? `. Over: ${overPurchaseSummary}` : ''}${hasUnitChange ? `. Unit: ${unitChangeSummary}` : ''}${isCreditTerm ? ` [CREDIT: ${paymentTerms}]` : ''}. Note: ${amendReason}`,
                        type: 'amendment',
                        requestId: reqId,
                        requestType: 'purchase',
                        department: liveReq.department || 'Store'
                    });
                } else {
                    const isSvcOrder = isServiceRequest(liveReq);
                    const creditNote = isCreditTerm ? ` (CREDIT — ${paymentTerms}, Due ${estimatedDueDate})` : '';
                    if (isSvcOrder) {
                        showNotification(`Service Order assigned to ${summarySupplier}${creditNote}! Complete / issue JCC when service is done.`);
                        if (liveReq.createdBy) {
                            await createInAppNotification({
                                recipientRole: null,
                                recipientUserId: liveReq.createdBy,
                                title: isCreditTerm ? 'Credit Service Provider Assigned' : 'Service Provider Assigned',
                                message: `${getDisplayRequestRef(liveReq)} (${liveReq.assetReference || liveReq.serviceCategory || 'Service'}) assigned to ${summarySupplier}${creditNote}. Scheduled: ${deliveryDate}. Sign off JCC upon completion.`,
                                type: 'ordered',
                                requestId: reqId,
                                requestType: 'service',
                                department: liveReq.department || ''
                            });
                        }
                    } else {
                        showNotification(`Order placed with ${summarySupplier}${creditNote}! Storekeeper can receive goods upon delivery.`);
                        await createInAppNotification({
                            recipientRole: 'Storekeeper',
                            title: isCreditTerm ? 'Credit PO Ordered with Supplier(s)' : 'PO Ordered with Supplier(s)',
                            message: `PO #${reqId.substring(0, 8)} ordered from ${summarySupplier}${creditNote}. Expected delivery: ${deliveryDate}. Ready to receive upon arrival.`,
                            type: 'ordered',
                            requestId: reqId,
                            requestType: 'purchase',
                            department: 'Store'
                        });
                    }
                    if (isCreditTerm) {
                        const prevCount = existingCredits ? existingCredits.allUnpaid.length : 0;
                        const prevBal = existingCredits ? existingCredits.totalUnpaidBalance : 0;
                        const sameVendorCnt = existingCredits ? existingCredits.sameVendorUnpaid.length : 0;
                        const titlePrefix = prevCount > 0 ? 'Additional Unpaid Credit PO Placed' : 'Credit Purchase Placed';
                        const priorMsg = prevCount > 0
                            ? ` Note: ${prevCount} other unpaid credit PO(s) already open (${formatMoney(prevBal, cfg.currency)}${sameVendorCnt > 0 ? `, ${sameVendorCnt} with same vendor` : ''}).`
                            : '';
                        await createInAppNotification({
                            recipientRole: 'General Manager',
                            recipientRoles: ['General Manager', 'Finance Manager'],
                            title: `${titlePrefix} (${getDisplayRequestRef(liveReq)})`,
                            message: `Purchasing placed ${getDisplayRequestRef(liveReq)} on CREDIT (${paymentTerms}, Due ${estimatedDueDate}) with ${summarySupplier} for ${formatMoney(totals.totalCost, cfg.currency)}.${priorMsg}`,
                            type: 'credit_alert',
                            requestId: reqId,
                            requestType: 'purchase',
                            department: liveReq.department || 'Store'
                        });
                    }
                    if (evalRes.isChanged) {
                        const sign = evalRes.deltaAmount > 0 ? '+' : '';
                        await createInAppNotification({
                            recipientRole: 'General Manager',
                            recipientRoles: ['General Manager', 'Finance Manager'],
                            title: evalRes.isIncrease ? 'PO Ordered With Price Adjustment' : 'PO Ordered With Cost Savings',
                            message: `PO #${reqId.substring(0, 8)} ordered (${summarySupplier}) at ${formatMoney(totals.totalCost, cfg.currency)} (${sign}${evalRes.deltaPct}% vs est. ${formatMoney(origEstimateTotal, cfg.currency)}). Reason: ${amendReason}`,
                            type: 'amendment',
                            requestId: reqId,
                            requestType: 'purchase',
                            department: liveReq.department || 'Store'
                        });
                    }
                }
            } catch (error) {
                console.error("Error marking PO as ordered:", error);
                showNotification("Failed to update purchase order.", true);
            } finally {
                hideLoadingOverlay();
            }
        };

        if (isCreditTerm && existingCredits && existingCredits.allUnpaid.length > 0) {
            hideLoadingOverlay();
            const lines = [];
            lines.push(`CREDIT PURCHASE WARNING (${paymentTerms})`);
            lines.push('');
            if (existingCredits.sameVendorUnpaid.length > 0) {
                lines.push(`Same vendor already has ${existingCredits.sameVendorUnpaid.length} unpaid credit PO(s) (${formatMoney(existingCredits.sameVendorBalance, cfg.currency)}):`);
                existingCredits.sameVendorUnpaid.slice(0, 4).forEach(r => {
                    lines.push(`• ${r.ref} — ${r.supplier}: ${formatMoney(r.balanceDue, cfg.currency)} (Due ${r.dueDate || 'N/A'}${r.isOverdue ? ' • OVERDUE' : ''})`);
                });
                if (existingCredits.sameVendorUnpaid.length > 4) lines.push(`• +${existingCredits.sameVendorUnpaid.length - 4} more`);
                lines.push('');
            }
            if (existingCredits.otherVendorUnpaid.length > 0) {
                lines.push(`Other unpaid credit POs open: ${existingCredits.otherVendorUnpaid.length} (${formatMoney(roundQty(existingCredits.totalUnpaidBalance - existingCredits.sameVendorBalance, 2), cfg.currency)}${existingCredits.overdueCount > 0 ? ` • ${existingCredits.overdueCount} overdue hotel-wide` : ''})`);
                existingCredits.otherVendorUnpaid.slice(0, 3).forEach(r => {
                    lines.push(`• ${r.ref} — ${r.supplier}: ${formatMoney(r.balanceDue, cfg.currency)}`);
                });
                if (existingCredits.otherVendorUnpaid.length > 3) lines.push(`• +${existingCredits.otherVendorUnpaid.length - 3} more`);
                lines.push('');
            }
            lines.push('Do you still want to proceed and place this credit purchase?');
            showConfirmModal(lines.join('\n'), () => {
                commitOrder();
            });
            return;
        }

        await commitOrder();
    } catch (error) {
        console.error("Error marking PO as ordered:", error);
        showNotification("Failed to update purchase order.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Handles the Requesting Department (or GM/Admin) response to a Purchasing Cash-Shortage / Partial Qty request.
 * decision: 'accept' (proceed with reduced qty -> Ordered or Amendment Pending) | 'hold' (decline partial & restore full qty -> Approved).
 */
export async function handleQtyConsentDecision(reqId, decision = 'accept') {
    const req = (state.allRequestsCache || []).find(r => r.id === reqId);
    if (!req) {
        showNotification("Request not found.", true);
        return;
    }
    const normRole = normalizeRole(state.userRole);
    const canDecide = req.createdBy === state.userId || hasPermission(state.userRole, 'override_qty_consent');
    if (!canDecide) {
        showNotification("Only the requesting department or General Manager can respond to this shortage notice.", true);
        return;
    }
    if (req.status !== 'Qty Consent Pending') {
        showNotification(`This request is already "${req.status}".`, true);
        return;
    }

    const isAccept = decision === 'accept';
    const refLabel = getDisplayRequestRef(req);
    const confirmMsg = isAccept
        ? `Accept reduced purchase (${req.shortageSummary || 'partial qty'}) for ${refLabel} and proceed with ordering?`
        : `Decline partial purchase and hold ${refLabel} in "Approved" status until full quantity can be bought?`;

    showConfirmModal(confirmMsg, async () => {
        showLoadingOverlay(isAccept ? "Confirming reduced quantity..." : "Restoring full approved quantity...");
        try {
            const userEmail = state.auth?.currentUser?.email || normRole;
            const reqDocRef = doc(state.db, 'requests', reqId);

            const txResult = await runTransaction(state.db, async (tx) => {
                const snap = await tx.get(reqDocRef);
                if (!snap.exists()) throw new Error("Purchase order no longer exists.");
                const live = { id: snap.id, ...snap.data() };
                if (live.status !== 'Qty Consent Pending') {
                    throw new Error(`Status already changed to ${live.status}.`);
                }

                if (isAccept) {
                    const nextStatus = live.requiresPriceAmendmentAfterConsent ? 'Amendment Pending' : 'Ordered';
                    const patch = {
                        status: nextStatus,
                        shortagePending: false,
                        requiresPriceAmendmentAfterConsent: false,
                        shortageConsentDecision: 'Accepted Reduced Qty',
                        shortageDecidedBy: state.userId || '',
                        shortageDecidedByEmail: userEmail,
                        shortageDecidedAt: serverTimestamp()
                    };
                    if (nextStatus === 'Ordered') {
                        patch.orderedAt = serverTimestamp();
                        patch.orderedBy = live.shortageProposedBy || state.userId || '';
                        patch.orderedByEmail = live.shortageProposedByEmail || userEmail;
                        patch.isCreditPurchase = Boolean(live.isCreditPurchase) || isCreditPaymentTerm(live.paymentTerms);
                        patch.paymentStatus = live.paymentStatus || 'Unpaid';
                        patch.paymentDueDate = live.paymentDueDate || computePaymentDueDateIso(new Date(), live.paymentTerms);
                    }
                    tx.update(reqDocRef, patch);
                    return { live, nextStatus };
                }

                const restoredItems = (live.items || []).map(it => ({
                    ...it,
                    notPurchased: false,
                    quantity: Number(it.originalRequestedQuantity ?? it.quantity ?? 0)
                }));
                const restoredTotals = computeRequestTotals({
                    items: restoredItems,
                    taxRate: Number(live.taxRate || 0),
                    discountAmount: Number(live.originalDiscountAmount ?? live.discountAmount ?? 0),
                    taxIncluded: Boolean(live.taxIncluded)
                });
                const restoredTotalCost = Number(live.originalApprovedTotalCost ?? restoredTotals.totalCost);

                tx.update(reqDocRef, {
                    status: 'Approved',
                    items: restoredItems,
                    subtotalCost: Number(live.originalSubtotalCost ?? restoredTotals.subtotal),
                    taxAmount: Number(live.originalTaxAmount ?? restoredTotals.taxAmount),
                    discountAmount: Number(live.originalDiscountAmount ?? restoredTotals.discountAmount),
                    totalCost: restoredTotalCost,
                    shortagePending: false,
                    requiresPriceAmendmentAfterConsent: false,
                    shortageConsentDecision: 'Declined — Hold for Full Qty',
                    shortageDecidedBy: state.userId || '',
                    shortageDecidedByEmail: userEmail,
                    shortageDecidedAt: serverTimestamp()
                });
                return { live, nextStatus: 'Approved' };
            });

            if (txResult.nextStatus === 'Ordered') {
                const vendorIdsToBump = [...new Set([
                    txResult.live.vendorId,
                    ...(Array.isArray(txResult.live.vendors) ? txResult.live.vendors.map(v => v.vendorId) : [])
                ].filter(Boolean))];
                for (const vid of vendorIdsToBump) {
                    try {
                        await updateDoc(doc(state.db, 'vendors', vid), {
                            orderCount: increment(1),
                            lastOrderAt: serverTimestamp()
                        });
                    } catch (_) {
                        // ignore non-privileged user or missing vendor doc
                    }
                }
            }

            hideRequestDetailsModal();
            patchRequestInCaches(reqId, {
                status: txResult.nextStatus,
                shortagePending: false,
                shortageConsentDecision: isAccept ? 'Accepted Reduced Qty' : 'Declined — Hold for Full Qty'
            });
            renderApprovals(state.allRequestsCache);
            updateSidebarBadges();
            renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
            renderDashboard(state.allRequestsCache);
            updateStats(state.allRequestsCache, null);
            applyReportFilters();

            if (txResult.nextStatus === 'Ordered') {
                showNotification("Reduced quantity accepted! PO is now Ordered and Storekeeper can receive delivery.");
                await createInAppNotification({
                    recipientRole: 'Purchasing',
                    recipientRoles: ['Purchasing', 'Storekeeper', 'General Manager', 'Finance Manager'],
                    title: `Partial Purchase Approved by ${txResult.live.department || 'Department'}`,
                    message: `${txResult.live.department || 'Department'} accepted reduced qty (${txResult.live.shortageSummary || ''}) for PO #${reqId.substring(0, 8)}. Ordered with ${txResult.live.supplier || 'vendor'}.`,
                    type: 'ordered',
                    requestId: reqId,
                    requestType: 'purchase',
                    department: txResult.live.department || 'Store'
                });
            } else if (txResult.nextStatus === 'Amendment Pending') {
                showNotification("Reduced quantity accepted! Unit price increase still requires General Manager approval.");
                await createInAppNotification({
                    recipientRole: 'General Manager',
                    recipientRoles: ['General Manager', 'Finance Manager'],
                    title: 'Dept Accepted Partial Qty — Price Approval Needed',
                    message: `${txResult.live.department || 'Department'} accepted ${txResult.live.shortageSummary || 'partial qty'} on PO #${reqId.substring(0, 8)}, and unit price quote needs GM sign-off.`,
                    type: 'amendment',
                    requestId: reqId,
                    requestType: 'purchase',
                    department: txResult.live.department || 'Hotel'
                });
            } else {
                showNotification("Partial purchase declined. PO returned to Approved for full quantity.");
                await createInAppNotification({
                    recipientRole: 'Purchasing',
                    recipientRoles: ['Purchasing', 'General Manager', 'Finance Manager'],
                    title: `Partial Qty Declined — Hold PO #${reqId.substring(0, 8)}`,
                    message: `${txResult.live.department || 'Department'} declined partial qty (${txResult.live.shortageSummary || ''}) and asked to hold for full quantity.`,
                    type: 'shortage_declined',
                    requestId: reqId,
                    requestType: 'purchase',
                    department: txResult.live.department || 'Hotel'
                });
            }
        } catch (err) {
            console.error("Shortage consent decision error:", err);
            showNotification(err?.message || "Failed to record partial quantity decision.", true);
        } finally {
            hideLoadingOverlay();
        }
    });
}

/**
 * Flow A: Storekeeper issues items from hotel store to department.
 * Uses an atomic Firestore transaction to decrement stock, update requisition status,
 * and append immutable Stock Movement audit entries together.
 */
export async function handleIssueRequisitionSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'issue_store_stock')) {
        showNotification("You don't have permission to issue store stock.", true);
        return;
    }

    const reqId = document.getElementById('issue-req-id').value;
    const recipient = document.getElementById('issue-req-recipient').value.trim();
    const issueNotes = document.getElementById('issue-req-notes').value.trim();

    if (!reqId || !recipient) {
        showNotification("Please provide the staff member / recipient name.", true);
        return;
    }

    // Read all inputs for issued quantities before opening transaction
    const qtyInputs = document.querySelectorAll('#issue-requisition-form .issue-qty-input');
    const issueMap = {};
    let totalIssuedThisTime = 0;
    let anyInputAvailable = false;

    qtyInputs.forEach(input => {
        const idx = parseInt(input.dataset.index, 10);
        const max = parseFloat(input.dataset.max) || 0;
        if (max > 0) anyInputAvailable = true;
        const qty = Math.max(0, parseFloat(input.value) || 0);
        issueMap[idx] = qty;
        totalIssuedThisTime += qty;
    });

    if (totalIssuedThisTime <= 0) {
        if (!anyInputAvailable) {
            showNotification("Cannot issue: All requested items on this requisition currently have 0 store stock available. Please restock the store first.", true);
        } else {
            showNotification("Please enter at least 1 unit in the 'Issue Now' column for the item(s) you wish to dispense.", true);
        }
        return;
    }

    const reqDocRef = doc(state.db, 'requests', reqId);
    showLoadingOverlay();
    try {
        const preSnap = await getDoc(reqDocRef);
        if (!preSnap.exists()) {
            showNotification("Requisition record not found.", true);
            return;
        }
        const preItems = preSnap.data().items || [];
        const resolvedRefs = new Map();
        for (let i = 0; i < preItems.length; i++) {
            if ((issueMap[i] || 0) <= 0) continue;
            const ref = await resolveInventoryDocRef(preItems[i]);
            if (!ref) {
                showNotification(`Item "${preItems[i].name}" is not registered in hotel inventory database.`, true);
                return;
            }
            resolvedRefs.set(i, ref);
        }

        const txResult = await runTransaction(state.db, async (transaction) => {
            // Read Phase (must precede all writes in Firestore transactions)
            const reqSnap = await transaction.get(reqDocRef);
            if (!reqSnap.exists()) throw new ValidationError("Request record not found.");
            const reqData = reqSnap.data();
            const isPO = isPurchaseRequest(reqData);
            const allowedStatuses = isPO
                ? ['Received', 'Partially Received', 'Partially Issued']
                : ['Approved', 'Partially Issued'];
            if (!allowedStatuses.includes(reqData.status)) {
                throw new ValidationError(`Request status is "${reqData.status}" and cannot be issued.`);
            }
            const items = reqData.items || [];

            const uniqueInvRefs = new Map();
            resolvedRefs.forEach((ref) => {
                if (!uniqueInvRefs.has(ref.id)) uniqueInvRefs.set(ref.id, ref);
            });

            const liveInventory = new Map();
            for (const [id, ref] of uniqueInvRefs.entries()) {
                const invSnap = await transaction.get(ref);
                if (!invSnap.exists()) {
                    throw new ValidationError("One of the requested inventory items no longer exists.");
                }
                const data = invSnap.data();
                liveInventory.set(id, {
                    ref,
                    data,
                    runningStock: Number(data.stock || 0)
                });
            }

            // Validation & Computation Phase
            const updatedItems = [...items];
            const movementsToWrite = [];

            for (let i = 0; i < updatedItems.length; i++) {
                const toIssue = issueMap[i] || 0;
                if (toIssue <= 0) continue;

                const item = updatedItems[i];
                const capQty = isPO ? Number(item.receivedQuantity || 0) : Number(item.quantity || 0);
                const remainingNeeded = roundQty(capQty - (item.issuedQuantity || 0));
                if (toIssue > (remainingNeeded + 0.0001)) {
                    throw new ValidationError(`Cannot issue ${toIssue} for "${item.name}"; only ${remainingNeeded} available to issue.`);
                }

                const ref = resolvedRefs.get(i);
                const invState = ref ? liveInventory.get(ref.id) : null;
                if (!invState) {
                    throw new ValidationError(`Item "${item.name}" is not registered in hotel inventory database.`);
                }

                const currentStock = invState.runningStock;
                const invData = invState.data;
                const conversionFactor = Number(item.conversionFactor) || getUnitConversionFactor(item.unit, invData.unit, invData.packageSize);
                const deductBaseQty = roundQty(toIssue * conversionFactor);

                if (currentStock < deductBaseQty) {
                    throw new ValidationError(`Insufficient store stock for "${item.name}". In store: ${currentStock} ${invData.unit || 'units'}, attempting to issue: ${deductBaseQty} ${invData.unit || 'units'} (${toIssue} ${item.unit}).`);
                }

                const newStock = roundQty(Math.max(0, currentStock - deductBaseQty));
                invState.runningStock = newStock;

                movementsToWrite.push(buildMovementEntry({
                    itemId: ref.id,
                    itemName: item.name,
                    category: invData.category || reqData.department || 'General',
                    type: 'OUT',
                    quantity: deductBaseQty,
                    previousStock: currentStock,
                    newStock,
                    department: reqData.department || 'Store',
                    recipient,
                    reason: `Issued ${toIssue} ${item.unit || invData.unit || 'units'}${conversionFactor !== 1 ? ` (${deductBaseQty} ${invData.unit || 'units'})` : ''} for ${isPO ? 'PO' : 'Requisition'} #${reqId.substring(0, 8)}${issueNotes ? ' - ' + issueNotes : ''}`
                }));

                updatedItems[i] = {
                    ...item,
                    issuedQuantity: roundQty((item.issuedQuantity || 0) + toIssue)
                };
            }

            const allReceivedPO = isPO ? updatedItems.every(it => (it.receivedQuantity || 0) >= (it.quantity - 0.0001)) : true;
            const allFulfilled = updatedItems.every(it => (it.issuedQuantity || 0) >= (it.quantity - 0.0001));
            const newStatus = isPO
                ? (!allReceivedPO ? 'Partially Received' : (allFulfilled ? 'Issued' : 'Partially Issued'))
                : (allFulfilled ? 'Issued' : 'Partially Issued');

            // Write Phase (all atomic within one transaction)
            liveInventory.forEach((invState) => {
                transaction.set(invState.ref, { stock: invState.runningStock }, { merge: true });
            });
            movementsToWrite.forEach((movement) => {
                transaction.set(doc(collection(state.db, 'stock_movements')), movement);
            });
            transaction.set(reqDocRef, {
                status: newStatus,
                items: updatedItems,
                lastIssuedAt: serverTimestamp(),
                lastIssuedBy: state.userId,
                lastIssuedByEmail: state.auth?.currentUser?.email || 'Storekeeper',
                lastIssuedRecipient: recipient,
                issueNotes: issueNotes || '',
                received: isPO ? allReceivedPO : allFulfilled
            }, { merge: true });

            return { allFulfilled, reqData, isPO };
        });

        hideIssueRequisitionModal();
        patchRequestInCaches(reqId, { status: txResult.allFulfilled ? 'Issued' : 'Partially Issued' });
        renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
        renderDashboard(state.allRequestsCache);
        renderUnpaidCreditsBanner(state.allRequestsCache);
        updateStats(state.allRequestsCache, null);
        applyReportFilters();
        showNotification(txResult.allFulfilled
            ? `${txResult.isPO ? 'PO' : 'Requisition'} #${reqId.substring(0, 8)} fully issued to ${recipient}! Store stock updated.`
            : `${txResult.isPO ? 'PO' : 'Requisition'} #${reqId.substring(0, 8)} partially issued (${totalIssuedThisTime} units). Store stock decreased.`
        );

        // Notify original requester only that items were issued
        if (txResult.reqData.createdBy) {
            await createInAppNotification({
                recipientRole: null,
                recipientUserId: txResult.reqData.createdBy,
                title: txResult.allFulfilled ? 'Items Issued to Your Department' : 'Items Partially Issued',
                message: `${totalIssuedThisTime} unit(s) issued for #${reqId.substring(0, 8)} to ${recipient}. Available for pickup / delivered.`,
                type: 'issued',
                requestId: reqId,
                requestType: txResult.reqData.requestType || 'requisition',
                department: txResult.reqData.department || ''
            });
        }
    } catch (error) {
        if (error instanceof ValidationError) {
            showNotification(error.message, true);
        } else {
            console.error("Error issuing requisition:", error);
            showNotification("Failed to issue requisition items. Check console for details.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Flow B: Storekeeper receives PO goods from supplier into hotel store.
 * Atomically increments inventory stock, recalculates weighted average unit cost,
 * updates PO fulfillment status, and logs immutable audit trail entries.
 */
export async function handleReceiveGoodsSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'receive_po_goods')) {
        showNotification("You don't have permission to receive vendor PO goods.", true);
        return;
    }

    const reqId = document.getElementById('receive-goods-po-id').value;
    const receivingStore = (document.getElementById('receive-goods-store')?.value || getHotelSettings().receivingStoreName || 'Central Store').trim() || 'Central Store';
    const invoice = document.getElementById('receive-goods-invoice').value.trim();
    const receiveNotes = document.getElementById('receive-goods-notes').value.trim();
    const directIssueCb = document.getElementById('receive-goods-direct-issue');
    const requestedDirectIssue = Boolean(directIssueCb && directIssueCb.checked);
    if (requestedDirectIssue && !hasPermission(state.userRole, 'issue_store_stock')) {
        showNotification("You have permission to receive goods into Store, but issuing directly to departments requires the Issue Store Stock permission.", true);
        return;
    }
    const directIssue = requestedDirectIssue;
    const directRecipient = (document.getElementById('receive-goods-recipient')?.value || '').trim();

    if (!reqId) {
        showNotification("Invalid Purchase Order reference.", true);
        return;
    }
    if (directIssue && !directRecipient) {
        showNotification("Please enter who the delivered goods are being issued to.", true);
        return;
    }

    // Read all inputs for received quantities, damaged/short units, and actual unit prices
    const qtyInputs = document.querySelectorAll('#receive-goods-form .receive-goods-qty-input');
    const damagedInputs = document.querySelectorAll('#receive-goods-form .receive-goods-damaged-input');
    const priceInputs = document.querySelectorAll('#receive-goods-form .receive-goods-price-input');

    const receiveMap = {};
    let totalReceivedThisTime = 0;

    qtyInputs.forEach(input => {
        const idx = parseInt(input.dataset.index, 10);
        const qty = Math.max(0, parseFloat(input.value) || 0);
        receiveMap[idx] = { qty, damaged: 0 };
        totalReceivedThisTime += qty;
    });

    damagedInputs.forEach(input => {
        const idx = parseInt(input.dataset.index, 10);
        const dmg = Math.max(0, parseFloat(input.value) || 0);
        if (receiveMap[idx]) {
            receiveMap[idx].damaged = dmg;
        }
    });

    priceInputs.forEach(input => {
        const idx = parseInt(input.dataset.index, 10);
        const price = Math.max(0, parseFloat(input.value) || 0);
        if (receiveMap[idx]) {
            receiveMap[idx].price = price;
        }
    });
    document.querySelectorAll('#receive-goods-form .receive-goods-batch-input').forEach(input => {
        const idx = parseInt(input.dataset.index, 10);
        if (receiveMap[idx]) receiveMap[idx].batchNo = (input.value || '').trim();
    });
    document.querySelectorAll('#receive-goods-form .receive-goods-expiry-input').forEach(input => {
        const idx = parseInt(input.dataset.index, 10);
        if (receiveMap[idx]) receiveMap[idx].expiryDate = (input.value || '').trim();
    });

    if (totalReceivedThisTime <= 0) {
        showNotification("Please specify at least 1 unit received from supplier.", true);
        return;
    }

    const reqDocRef = doc(state.db, 'requests', reqId);
    showLoadingOverlay();
    try {
        const preSnap = await getDoc(reqDocRef);
        if (!preSnap.exists()) {
            showNotification("Purchase order record not found.", true);
            return;
        }
        const preItems = preSnap.data().items || [];
        const resolvedRefs = new Map();
        for (let i = 0; i < preItems.length; i++) {
            if (!receiveMap[i] || receiveMap[i].qty <= 0) continue;
            const ref = await resolveInventoryDocRef(preItems[i]);
            if (ref) resolvedRefs.set(i, ref);
        }

        const txResult = await runTransaction(state.db, async (transaction) => {
            // Read Phase
            const reqSnap = await transaction.get(reqDocRef);
            if (!reqSnap.exists()) throw new ValidationError("Purchase order record not found.");
            const reqData = reqSnap.data();
            if (reqData.status !== 'Ordered' && reqData.status !== 'Partially Received') {
                throw new ValidationError(`Purchase Order status is "${reqData.status}" and cannot receive goods.`);
            }
            const items = reqData.items || [];

            const uniqueInvRefs = new Map();
            resolvedRefs.forEach((ref) => {
                if (!uniqueInvRefs.has(ref.id)) uniqueInvRefs.set(ref.id, ref);
            });

            const liveInventory = new Map();
            for (const [id, ref] of uniqueInvRefs.entries()) {
                const invSnap = await transaction.get(ref);
                if (invSnap.exists()) {
                    const data = invSnap.data();
                    liveInventory.set(id, {
                        ref,
                        isNew: false,
                        data,
                        runningStock: Number(data.stock || 0),
                        runningPrice: Number(data.price || 0)
                    });
                }
            }

            // Track newly created items keyed by normalized name in case a PO repeats a new SKU
            const createdByNormName = new Map();
            const updatedItems = [...items];
            const movementsToWrite = [];
            const priceAlerts = [];

            for (let i = 0; i < updatedItems.length; i++) {
                const entry = receiveMap[i];
                if (!entry || entry.qty <= 0) continue;

                const toReceive = entry.qty;
                const actualUnitPrice = entry.price;
                const item = updatedItems[i];
                const itemSupplier = (item.supplier || reqData.supplier || 'Vendor').trim();
                const normName = (item.name || '').trim().toLowerCase();

                const existingRef = resolvedRefs.get(i);
                let invState = existingRef ? liveInventory.get(existingRef.id) : createdByNormName.get(normName);
                let itemInvId = '';
                let invCategory = reqData.department || 'Store';
                let receivedBaseQty = 0;
                let baseUnitName = item.baseUnit || item.unit || 'units';
                let actualBaseUnitPrice = 0;

                if (invState) {
                    const invData = invState.data;
                    const currentStock = invState.runningStock;
                    const currentPrice = invState.runningPrice;
                    invCategory = invData.category || reqData.department || 'Store';
                    itemInvId = invState.ref.id;
                    baseUnitName = invData.unit || baseUnitName;

                    const conversionFactor = Number(item.conversionFactor) || getUnitConversionFactor(item.unit, invData.unit, invData.packageSize);
                    receivedBaseQty = roundQty(toReceive * conversionFactor);
                    const effectivePrice = actualUnitPrice > 0 ? actualUnitPrice : (item.price || 0);
                    actualBaseUnitPrice = conversionFactor > 0 ? (effectivePrice / conversionFactor) : effectivePrice;

                    const newStock = roundQty(currentStock + receivedBaseQty);
                    const newPrice = currentStock > 0 && actualBaseUnitPrice > 0
                        ? Number((((currentStock * currentPrice) + (receivedBaseQty * actualBaseUnitPrice)) / newStock).toFixed(2))
                        : (actualBaseUnitPrice > 0 ? Number(actualBaseUnitPrice.toFixed(2)) : currentPrice);

                    const pctJump = computePriceChangePct(currentPrice, actualBaseUnitPrice);
                    if (pctJump !== null && pctJump >= 10) {
                        priceAlerts.push(`${item.name} (+${pctJump}%)`);
                    }

                    invState.runningStock = newStock;
                    invState.runningPrice = newPrice;
                    invState.lastSupplier = itemSupplier;
                    invState.lastVendorPrice = actualBaseUnitPrice > 0 ? Number(actualBaseUnitPrice.toFixed(2)) : currentPrice;
                    if (entry.batchNo || entry.expiryDate) {
                        invState.batches = mergeInventoryBatches(invState.batches ?? invData.batches ?? [], {
                            batchNo: entry.batchNo,
                            expiryDate: entry.expiryDate,
                            qty: receivedBaseQty
                        });
                    }
                    const defaultStoreLoc = getHotelSettings().receivingStoreName || 'Central Store';
                    const baseLocMap = invState.stockByLocation
                        ? { ...invState.stockByLocation }
                        : (invData.stockByLocation && typeof invData.stockByLocation === 'object' ? { ...invData.stockByLocation } : (currentStock > 0 ? { [defaultStoreLoc]: currentStock } : {}));
                    baseLocMap[receivingStore] = roundQty(Number(baseLocMap[receivingStore] || 0) + receivedBaseQty, 3);
                    invState.stockByLocation = baseLocMap;

                    movementsToWrite.push(buildMovementEntry({
                        itemId: invState.ref.id,
                        itemName: item.name,
                        category: invCategory,
                        type: 'IN',
                        quantity: receivedBaseQty,
                        previousStock: currentStock,
                        newStock,
                        unitPrice: Number(actualBaseUnitPrice.toFixed(2)),
                        department: 'Store',
                        supplier: itemSupplier,
                        deliveryNote: invoice || '',
                        recipient: 'Store / Warehouse',
                        reason: `PO Delivery Received (PO #${reqId.substring(0, 8)}): ${toReceive} ${item.unit}${conversionFactor !== 1 ? ` (${receivedBaseQty} ${invData.unit || 'units'} @ ${actualBaseUnitPrice.toFixed(2)}/${invData.unit || 'unit'})` : ''}${invoice ? ' Inv: ' + invoice : ''}${receiveNotes ? ' - ' + receiveNotes : ''}`
                    }));
                } else {
                    const conversionFactor = Number(item.conversionFactor) || (DEFAULT_UNIT_MULTIPLIERS[item.unit] || 1);
                    receivedBaseQty = roundQty(toReceive * conversionFactor);
                    const effectivePrice = actualUnitPrice > 0 ? actualUnitPrice : (item.price || 0);
                    actualBaseUnitPrice = conversionFactor > 0 ? (effectivePrice / conversionFactor) : effectivePrice;
                    const baseUnit = item.baseUnit || (conversionFactor > 1 ? 'Each' : item.unit);
                    baseUnitName = baseUnit;
                    invCategory = reqData.department || 'Store';
                    const newPrice = Number(actualBaseUnitPrice.toFixed(2));
                    const newRef = doc(collection(state.db, 'inventory'));
                    itemInvId = newRef.id;

                    invState = {
                        ref: newRef,
                        isNew: true,
                        data: {
                            name: item.name,
                            category: invCategory,
                            min: 5,
                            unit: baseUnit,
                            packageSize: item.packageSize || conversionFactor
                        },
                        runningStock: receivedBaseQty,
                        runningPrice: newPrice,
                        lastSupplier: itemSupplier,
                        lastVendorPrice: newPrice,
                        batches: (entry.batchNo || entry.expiryDate) ? mergeInventoryBatches([], { batchNo: entry.batchNo, expiryDate: entry.expiryDate, qty: receivedBaseQty }) : [],
                        stockByLocation: { [receivingStore]: receivedBaseQty }
                    };
                    liveInventory.set(newRef.id, invState);
                    createdByNormName.set(normName, invState);

                    movementsToWrite.push(buildMovementEntry({
                        itemId: newRef.id,
                        itemName: item.name,
                        category: invCategory,
                        type: 'IN',
                        quantity: receivedBaseQty,
                        previousStock: 0,
                        newStock: receivedBaseQty,
                        unitPrice: newPrice,
                        department: 'Store',
                        supplier: itemSupplier,
                        deliveryNote: invoice || '',
                        recipient: 'Store / Warehouse',
                        reason: `New Item PO Delivery (PO #${reqId.substring(0, 8)}): ${toReceive} ${item.unit}${conversionFactor !== 1 ? ` (${receivedBaseQty} ${baseUnit})` : ''}${invoice ? ' Inv: ' + invoice : ''}`
                    }));
                }

                let nextIssuedQty = Number(item.issuedQuantity || 0);
                if (directIssue && toReceive > 0) {
                    const prevStockAfterIn = invState.runningStock;
                    const postIssueStock = roundQty(Math.max(0, prevStockAfterIn - receivedBaseQty));
                    invState.runningStock = postIssueStock;
                    nextIssuedQty = roundQty(Math.min(item.quantity || 0, nextIssuedQty + toReceive));
                    movementsToWrite.push(buildMovementEntry({
                        itemId: itemInvId,
                        itemName: item.name,
                        category: invCategory,
                        type: 'OUT',
                        quantity: receivedBaseQty,
                        previousStock: prevStockAfterIn,
                        newStock: postIssueStock,
                        department: reqData.department || 'Department',
                        supplier: itemSupplier,
                        deliveryNote: invoice || '',
                        recipient: directRecipient,
                        reason: `Direct Handover to ${reqData.department || 'Department'} on PO Delivery #${reqId.substring(0, 8)}${invoice ? ' Inv: ' + invoice : ''}`
                    }));
                }

                updatedItems[i] = {
                    ...item,
                    estimatedPrice: item.estimatedPrice !== undefined ? Number(item.estimatedPrice) : Number(item.price || 0),
                    receivedQuantity: roundQty((item.receivedQuantity || 0) + toReceive),
                    issuedQuantity: nextIssuedQty,
                    damagedQuantity: roundQty((item.damagedQuantity || 0) + (entry.damaged || 0)),
                    actualPrice: actualUnitPrice > 0 ? actualUnitPrice : item.price
                };
            }

            const allFulfilled = updatedItems.every(it => Boolean(it.notPurchased) || (it.receivedQuantity || 0) >= (it.quantity - 0.0001));
            const allDirectIssued = directIssue && updatedItems.every(it => Boolean(it.notPurchased) || (it.issuedQuantity || 0) >= (it.quantity - 0.0001));
            const newStatus = !allFulfilled
                ? 'Partially Received'
                : (allDirectIssued ? 'Issued' : 'Received');
            const actualTotals = computeRequestTotals({
                items: updatedItems.map(it => ({
                    quantity: Number(it.quantity || 0),
                    price: Number((it.actualPrice > 0 ? it.actualPrice : it.price) || 0)
                })),
                taxRate: Number(reqData.taxRate || 0),
                discountAmount: Number(reqData.discountAmount || 0),
                taxIncluded: Boolean(reqData.taxIncluded)
            });
            const origBaseline = Number(reqData.estimatedTotalCost ?? reqData.totalCost ?? 0);
            const priceVarianceAmount = roundQty(actualTotals.totalCost - origBaseline, 2);

            // Write Phase
            liveInventory.forEach((invState) => {
                const supplierMeta = {
                    ...(invState.lastSupplier ? { lastSupplier: invState.lastSupplier } : { lastSupplier: reqData.supplier || '' }),
                    ...(invState.lastVendorPrice !== undefined ? { lastVendorPrice: invState.lastVendorPrice } : { lastVendorPrice: invState.runningPrice }),
                    ...(Array.isArray(invState.batches) ? { batches: invState.batches } : {}),
                    ...(invState.stockByLocation ? { stockByLocation: invState.stockByLocation } : {})
                };
                if (invState.isNew) {
                    transaction.set(invState.ref, {
                        ...invState.data,
                        ...supplierMeta,
                        stock: invState.runningStock,
                        price: invState.runningPrice,
                        createdAt: serverTimestamp(),
                        updatedAt: serverTimestamp()
                    });
                } else {
                    transaction.set(invState.ref, {
                        ...supplierMeta,
                        stock: invState.runningStock,
                        price: invState.runningPrice,
                        updatedAt: serverTimestamp()
                    }, { merge: true });
                }
            });
            movementsToWrite.forEach((movement) => {
                transaction.set(doc(collection(state.db, 'stock_movements')), movement);
            });
            const reqUpdatePayload = {
                status: newStatus,
                items: updatedItems,
                estimatedTotalCost: origBaseline,
                actualSubtotalCost: actualTotals.subtotal,
                actualTaxAmount: actualTotals.taxAmount,
                actualTotalCost: actualTotals.totalCost,
                priceVarianceAmount,
                hasPriceVariance: Math.abs(priceVarianceAmount) > 0.01,
                lastReceivedAt: serverTimestamp(),
                lastReceivedBy: state.userId,
                lastReceivedByEmail: state.auth?.currentUser?.email || 'Storekeeper',
                receivingStore,
                deliveryNote: invoice || '',
                receiveNotes: receiveNotes || '',
                received: allFulfilled,
                isCreditPurchase: Boolean(reqData.isCreditPurchase) || isCreditPaymentTerm(reqData.paymentTerms),
                paymentStatus: reqData.paymentStatus || 'Unpaid',
                paymentDueDate: reqData.paymentDueDate || computePaymentDueDateIso(reqData.orderedAt || new Date(), reqData.paymentTerms)
            };
            if (directIssue) {
                reqUpdatePayload.lastIssuedAt = serverTimestamp();
                reqUpdatePayload.lastIssuedBy = state.userId;
                reqUpdatePayload.lastIssuedByEmail = state.auth?.currentUser?.email || 'Storekeeper';
                reqUpdatePayload.lastIssuedRecipient = directRecipient;
            }
            transaction.set(reqDocRef, reqUpdatePayload, { merge: true });

            return { allFulfilled, allDirectIssued, reqData, priceAlerts, actualTotalCost: actualTotals.totalCost, priceVarianceAmount };
        });

        hideReceiveGoodsModal();
        patchRequestInCaches(reqId, {
            status: txResult.allDirectIssued ? 'Issued' : (txResult.allFulfilled ? 'Received' : 'Partially Received'),
            actualTotalCost: txResult.actualTotalCost,
            priceVarianceAmount: txResult.priceVarianceAmount
        });
        renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
        renderDashboard(state.allRequestsCache);
        renderUnpaidCreditsBanner(state.allRequestsCache);
        updateStats(state.allRequestsCache, null);
        applyReportFilters();
        showNotification(txResult.allDirectIssued
            ? `PO #${reqId.substring(0, 8)} received (GRN ready) and issued directly to ${directRecipient}!`
            : (txResult.allFulfilled
                ? `PO #${reqId.substring(0, 8)} fully received into Store! GRN is ready.`
                : `PO #${reqId.substring(0, 8)} partially received (${totalReceivedThisTime} units).${directIssue ? ` Handed over to ${directRecipient}.` : ''}`)
        );

        const priceAlertNote = txResult.priceAlerts?.length
            ? ` Price hike alert (>=10%): ${txResult.priceAlerts.join(', ')}.`
            : '';

        // Notify Purchasing, GM, and Finance Manager when delivery is partial or unit prices shifted
        const notifyFinanceGm = !txResult.allFulfilled || Math.abs(txResult.priceVarianceAmount || 0) > 0.01;
        await createInAppNotification({
            recipientRole: 'Purchasing',
            recipientRoles: notifyFinanceGm ? ['Purchasing', 'Finance Manager', 'General Manager'] : ['Purchasing'],
            title: txResult.allFulfilled ? 'PO Delivery Fully Received' : 'PO Delivery Partially Received',
            message: `${totalReceivedThisTime} unit(s) received into store for PO #${reqId.substring(0, 8)}${invoice ? ' (Inv: ' + invoice + ')' : ''}.${priceAlertNote}`,
            type: 'received',
            requestId: reqId,
            requestType: 'purchase',
            department: 'Store'
        });

        // Notify original requester if applicable
        if (txResult.reqData.createdBy && txResult.reqData.createdBy !== state.userId) {
            await createInAppNotification({
                recipientRole: null,
                recipientUserId: txResult.reqData.createdBy,
                title: directIssue ? 'Purchased Items Ready & Issued to Your Dept' : 'PO Delivery Arrived in Store',
                message: directIssue
                    ? `Items for #${reqId.substring(0, 8)} arrived and were directly issued to ${directRecipient}.`
                    : `Items for purchase order #${reqId.substring(0, 8)} have been received into the store.`,
                type: directIssue ? 'issued' : 'received',
                requestId: reqId,
                requestType: 'purchase',
                department: txResult.reqData.department || ''
            });
        }
    } catch (error) {
        if (error instanceof ValidationError) {
            showNotification(error.message, true);
        } else {
            console.error("Error receiving goods into store:", error);
            showNotification("Failed to receive goods. Check console for details.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Admin-only maintenance helper to normalize legacy request documents.
 */
export async function runOneTimeRequestAudit() {
    if (normalizeRole(state.userRole) !== 'System Administrator') return;
    try {
        const snap = await getDocs(collection(state.db, 'requests'));
        let migratedCount = 0;
        const batch = writeBatch(state.db);
        for (const d of snap.docs) {
            const data = d.data();
            let needsUpdate = false;
            const update = {};

            if (!data.requestType) {
                const isPO = data.department === 'Store' || data.department === 'Purchasing' || data.isRestockOrder === true;
                update.requestType = isPO ? 'Purchase Order' : 'Requisition';
                needsUpdate = true;
            }

            if (Array.isArray(data.items)) {
                let itemsModified = false;
                const newItems = data.items.map(item => {
                    let changed = false;
                    const it = { ...item };
                    if (it.issuedQuantity === undefined) {
                        it.issuedQuantity = (data.status === 'Issued' || data.received) ? it.quantity : 0;
                        changed = true;
                    }
                    if (it.receivedQuantity === undefined) {
                        it.receivedQuantity = (data.status === 'Received' || data.received) ? it.quantity : 0;
                        changed = true;
                    }
                    if (changed) itemsModified = true;
                    return it;
                });
                if (itemsModified) {
                    update.items = newItems;
                    needsUpdate = true;
                }
            }

            if (needsUpdate) {
                batch.set(d.ref, update, { merge: true });
                migratedCount++;
            }
        }
        if (migratedCount > 0) {
            await batch.commit();
            console.log(`[Audit] Checked ${snap.docs.length} requests, normalized ${migratedCount}.`);
        }
    } catch (err) {
        console.warn("[Audit] Notice:", err);
    }
}

// ============================================================================
// Inventory Actions
// ============================================================================

/**
 * Handles inventory item form submission (add or edit) using atomic Firestore transactions/batches.
 */
export async function handleItemFormSubmit(e) {
    e.preventDefault();
    const itemId = document.getElementById('item-id').value;
    const canManageSku = hasPermission(state.userRole, 'manage_inventory');
    const canAdjustStockPerm = hasPermission(state.userRole, 'adjust_inventory_stock');
    if (!canManageSku && !(itemId && canAdjustStockPerm)) {
        showNotification("You don't have permission to manage inventory items.", true);
        return;
    }
    const itemName = document.querySelector('#item-modal #item-name').value.trim();
    const itemCategory = document.getElementById('item-category').value;
    const itemUnitSelect = document.getElementById('item-unit')?.value || 'Each';
    const itemCustomUnit = document.getElementById('item-unit-custom')?.value.trim() || '';
    const itemUnit = itemUnitSelect === '__other__' ? (itemCustomUnit || 'Unit') : itemUnitSelect;
    const itemPackageSize = Number(document.getElementById('item-package-size')?.value) || 1;
    const itemStock = roundQty(document.getElementById('item-stock').value);
    const itemMin = roundQty(document.getElementById('item-min').value);
    const itemPrice = Number(document.getElementById('item-price').value);
    const itemReorderQty = Math.max(0, roundQty(document.getElementById('item-reorder-qty')?.value || 0));
    const itemAutoReplenish = document.getElementById('item-auto-replenish')?.checked === true;

    if (canManageSku && (!itemName || isNaN(itemStock) || itemStock < 0 || isNaN(itemMin) || itemMin < 0 || isNaN(itemPrice) || itemPrice < 0)) {
        showNotification("Please ensure all fields are valid (name not empty, stock/min/price non-negative).", true);
        return;
    }
    if (!canManageSku && (isNaN(itemStock) || itemStock < 0)) {
        showNotification("Please enter a valid non-negative physical stock count.", true);
        return;
    }

    const itemData = {
        name: itemName,
        category: itemCategory,
        unit: itemUnit,
        packageSize: itemPackageSize,
        stock: itemStock,
        min: itemMin,
        reorderQty: itemReorderQty,
        autoReplenish: itemAutoReplenish,
        price: itemPrice,
        updatedAt: serverTimestamp()
    };

    const curr = getHotelSettings().currency;
    showLoadingOverlay();
    try {
        const collectionRef = collection(state.db, 'inventory');
        if (itemId) {
            const reasonInput = document.getElementById('item-adjustment-reason')?.value.trim() || '';
            const itemDocRef = doc(collectionRef, itemId);

            // Read live DB stock & price inside transaction to avoid stale DOM drift
            const { stockDiff, livePrevStock, isIncrease, qtyChanged, resolvedName, resolvedUnit } = await runTransaction(state.db, async (transaction) => {
                const liveSnap = await transaction.get(itemDocRef);
                if (!liveSnap.exists()) throw new ValidationError("Inventory item no longer exists.");
                const liveData = liveSnap.data();
                const prevStock = Number(liveData.stock || 0);
                const prevPrice = Number(liveData.price || 0);
                const effName = canManageSku ? itemName : (liveData.name || itemName);
                const effCategory = canManageSku ? itemCategory : (liveData.category || 'Store');
                const effUnit = canManageSku ? itemUnit : (liveData.unit || 'Each');
                const effPrice = canManageSku ? itemPrice : prevPrice;
                const diff = roundQty(itemStock - prevStock);
                const inc = diff > 0;
                const changed = Math.abs(diff);

                if (changed >= 0.001 && !canAdjustStockPerm) {
                    throw new ValidationError("You don't have permission to adjust physical stock quantities.");
                }
                if (!canManageSku && changed < 0.001) {
                    throw new ValidationError("No change in stock quantity was entered.");
                }

                transaction.set(
                    itemDocRef,
                    canManageSku ? itemData : { stock: itemStock, updatedAt: serverTimestamp() },
                    { merge: true }
                );

                if (changed >= 0.001) {
                    const defaultReason = inc
                        ? `Physical recount / Stock increase (+${changed} ${effUnit})`
                        : `Physical recount / Stock decrease (-${changed} ${effUnit})`;
                    const fullReason = reasonInput
                        ? `Manual Stock Adjustment (${inc ? '+' : '-'}${changed} ${effUnit}): ${reasonInput}`
                        : `Manual Stock Adjustment: ${defaultReason}`;

                    transaction.set(doc(collection(state.db, 'stock_movements')), buildMovementEntry({
                        itemId,
                        itemName: effName,
                        category: effCategory,
                        type: inc ? 'IN' : 'OUT',
                        quantity: changed,
                        previousStock: prevStock,
                        newStock: itemStock,
                        unitPrice: effPrice,
                        department: 'Store',
                        recipient: inc ? 'Store Restock / Stock Recount' : 'Store Write-off / Stock Recount',
                        reason: fullReason
                    }));
                } else if (canManageSku && prevPrice !== effPrice) {
                    transaction.set(doc(collection(state.db, 'stock_movements')), buildMovementEntry({
                        itemId,
                        itemName: effName,
                        category: effCategory,
                        type: 'IN',
                        quantity: 0,
                        previousStock: prevStock,
                        newStock: itemStock,
                        unitPrice: effPrice,
                        department: 'Store',
                        recipient: 'Store Price Revaluation',
                        reason: `Unit valuation updated: ${formatMoney(prevPrice, curr)} ➔ ${formatMoney(effPrice, curr)}${reasonInput ? ' (' + reasonInput + ')' : ''}`
                    }));
                }

                return { stockDiff: diff, livePrevStock: prevStock, isIncrease: inc, qtyChanged: changed, resolvedName: effName, resolvedUnit: effUnit };
            });

            if (qtyChanged >= 0.001) {
                const defaultReason = isIncrease
                    ? `Physical recount / Stock increase (+${qtyChanged} ${resolvedUnit})`
                    : `Physical recount / Stock decrease (-${qtyChanged} ${resolvedUnit})`;
                await createInAppNotification({
                    recipientRole: 'General Manager',
                    title: `Stock Adjustment: ${resolvedName}`,
                    message: `${state.auth?.currentUser?.email || 'Storekeeper'} adjusted stock for "${resolvedName}": ${livePrevStock} ➔ ${itemStock} ${resolvedUnit} (${isIncrease ? '+' : '-'}${qtyChanged}). Reason: ${reasonInput || defaultReason}`,
                    type: 'info',
                    requestId: '',
                    requestType: '',
                    department: 'Store'
                });
                showNotification(`Item "${resolvedName}" updated. Stock adjustment (${isIncrease ? '+' : '-'}${qtyChanged} ${resolvedUnit}) logged to audit trail!`);
            } else {
                showNotification("Item updated successfully!");
            }
        } else {
            const existingMatch = findInventoryItem({ name: itemName });
            const q = query(collectionRef, where("name", "==", itemName));
            const querySnapshot = await getDocs(q);
            if (existingMatch || !querySnapshot.empty) {
                showNotification(`An inventory item matching "${itemName}" already exists.`, true);
                return;
            }

            const batch = writeBatch(state.db);
            const newDocRef = doc(collectionRef);
            batch.set(newDocRef, { ...itemData, createdAt: serverTimestamp() });
            if (itemStock > 0) {
                batch.set(doc(collection(state.db, 'stock_movements')), buildMovementEntry({
                    itemId: newDocRef.id,
                    itemName,
                    category: itemCategory,
                    type: 'IN',
                    quantity: itemStock,
                    previousStock: 0,
                    newStock: itemStock,
                    unitPrice: itemPrice,
                    department: 'Store',
                    recipient: 'Store Warehouse / Initial Setup',
                    reason: `Initial Opening Stock Registered (+${itemStock} ${itemUnit})`
                }));
            }
            await batch.commit();
            showNotification("Item added successfully with initial stock logged!");
        }
        hideItemModal();
    } catch (error) {
        if (error instanceof ValidationError) {
            showNotification(error.message, true);
        } else {
            console.error("Error saving inventory item: ", error);
            showNotification("Failed to save item.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Deletes an inventory item atomically after writing off remaining stock to the ledger.
 */
export async function deleteInventoryItem(id) {
    if (!hasPermission(state.userRole, 'delete_inventory_items')) {
        showNotification("You don't have permission to delete inventory items.", true);
        return;
    }
    showConfirmModal("Are you sure you want to delete this item? This action cannot be undone.", async () => {
        showLoadingOverlay();
        try {
            const itemDocRef = doc(state.db, 'inventory', id);
            await runTransaction(state.db, async (transaction) => {
                const snap = await transaction.get(itemDocRef);
                if (!snap.exists()) return;
                const data = snap.data();
                const remainingStock = roundQty(data.stock || 0);
                if (remainingStock > 0) {
                    transaction.set(doc(collection(state.db, 'stock_movements')), buildMovementEntry({
                        itemId: id,
                        itemName: data.name || 'Deleted Item',
                        category: data.category || 'Store',
                        type: 'OUT',
                        quantity: remainingStock,
                        previousStock: remainingStock,
                        newStock: 0,
                        unitPrice: Number(data.price || 0),
                        department: 'Store',
                        recipient: 'Item Deletion / Write-off',
                        reason: `Item removed from inventory catalog (Stock written off: ${remainingStock} ${data.unit || 'units'})`
                    }));
                }
                transaction.delete(itemDocRef);
            });
            showNotification("Item deleted.");
        } catch (error) {
            console.error("Error deleting item:", error);
            showNotification("Failed to delete item.", true);
        } finally {
            hideLoadingOverlay();
        }
    });
}

/**
 * Handles issuing stock out of the store to a department/staff member atomically.
 */
export async function handleIssueStock(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'issue_store_stock')) {
        showNotification("You don't have permission to issue inventory items.", true);
        return;
    }

    const itemId = document.getElementById('issue-item-id').value;
    const quantity = roundQty(document.getElementById('issue-quantity').value);
    const department = document.getElementById('issue-department').value;
    const recipient = document.getElementById('issue-recipient').value.trim();
    const reason = document.getElementById('issue-reason').value.trim();

    if (!itemId || isNaN(quantity) || quantity <= 0) {
        showNotification("Please specify a valid quantity to issue.", true);
        return;
    }
    if (!department || !recipient) {
        showNotification("Please provide both the receiving department and staff member name.", true);
        return;
    }

    const itemDocRef = doc(state.db, 'inventory', itemId);
    showLoadingOverlay();
    try {
        const { itemName, newStock } = await runTransaction(state.db, async (transaction) => {
            const snap = await transaction.get(itemDocRef);
            if (!snap.exists()) throw new ValidationError("Inventory item not found.");
            const data = snap.data();
            const liveStock = Number(data.stock || 0);
            if (quantity > liveStock) {
                throw new ValidationError(`Cannot issue ${quantity} units. Only ${liveStock} currently in store!`);
            }
            const nextStock = roundQty(liveStock - quantity);
            transaction.set(itemDocRef, { stock: nextStock, updatedAt: serverTimestamp() }, { merge: true });
            transaction.set(doc(collection(state.db, 'stock_movements')), buildMovementEntry({
                itemId,
                itemName: data.name || 'Item',
                category: data.category || 'General',
                type: 'OUT',
                quantity,
                previousStock: liveStock,
                newStock: nextStock,
                department,
                recipient,
                reason: reason || 'Internal hotel usage'
            }));
            return { itemName: data.name || 'Item', newStock: nextStock };
        });

        hideIssueModal();
        showNotification(`Issued ${quantity} units of ${itemName} to ${recipient} (${department}). Remaining stock: ${newStock}`);
    } catch (error) {
        if (error instanceof ValidationError) {
            showNotification(error.message, true);
        } else {
            console.error("Error issuing stock:", error);
            showNotification("Failed to issue stock. Check console for details.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Handles receiving stock directly into the warehouse atomically.
 */
export async function handleReceiveStock(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'receive_po_goods')) {
        showNotification("You don't have permission to receive inventory into the store.", true);
        return;
    }

    const itemId = document.getElementById('receive-item-id').value;
    const quantity = roundQty(document.getElementById('receive-quantity').value);
    const unitPrice = Number(document.getElementById('receive-price').value || 0);
    const supplier = document.getElementById('receive-supplier').value.trim();
    const invoice = document.getElementById('receive-invoice').value.trim();
    const notes = document.getElementById('receive-notes').value.trim();

    if (!itemId) {
        showNotification("Please select a valid inventory item to stock in.", true);
        return;
    }
    if (isNaN(quantity) || quantity <= 0) {
        showNotification("Please specify a valid positive quantity received.", true);
        return;
    }
    if (!supplier) {
        showNotification("Please provide the supplier or vendor name.", true);
        return;
    }

    let fullReason = `Vendor Delivery: ${supplier}`;
    if (invoice) fullReason += ` (Ref: ${invoice})`;
    if (notes) fullReason += ` - ${notes}`;

    const itemDocRef = doc(state.db, 'inventory', itemId);
    showLoadingOverlay();
    try {
        const { itemName, newStock } = await runTransaction(state.db, async (transaction) => {
            const snap = await transaction.get(itemDocRef);
            if (!snap.exists()) throw new ValidationError("Inventory item not found.");
            const data = snap.data();
            const liveStock = Number(data.stock || 0);
            const livePrice = Number(data.price || 0);
            const nextStock = roundQty(liveStock + quantity);

            const updateData = { stock: nextStock, updatedAt: serverTimestamp() };
            if (unitPrice > 0) {
                updateData.price = liveStock > 0
                    ? Number((((liveStock * livePrice) + (quantity * unitPrice)) / nextStock).toFixed(2))
                    : Number(unitPrice.toFixed(2));
            }

            transaction.set(itemDocRef, updateData, { merge: true });
            transaction.set(doc(collection(state.db, 'stock_movements')), buildMovementEntry({
                itemId,
                itemName: data.name || 'Item',
                category: data.category || 'General',
                type: 'IN',
                quantity,
                previousStock: liveStock,
                newStock: nextStock,
                unitPrice: unitPrice > 0 ? Number(unitPrice.toFixed(2)) : livePrice,
                department: 'Store',
                supplier,
                deliveryNote: invoice || '',
                recipient: 'Store / Warehouse',
                reason: fullReason
            }));
            return { itemName: data.name || 'Item', newStock: nextStock };
        });

        hideReceiveModal();
        showNotification(`Successfully received ${quantity} units of ${itemName} into Store! New stock: ${newStock}`);
    } catch (error) {
        if (error instanceof ValidationError) {
            showNotification(error.message, true);
        } else {
            console.error("Error receiving stock:", error);
            showNotification("Failed to receive stock into store. Check console for details.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

// ============================================================================
// Budget Actions
// ============================================================================

/**
 * Handles setting a department budget.
 */
export async function handleSetBudget() {
    if (!hasPermission(state.userRole, 'manage_budgets')) {
        showNotification("You don't have permission to set budgets.", true);
        return;
    }
    const department = document.getElementById('budget-department').value;
    const monthInput = document.getElementById('budget-month').value;
    const amount = Number(document.getElementById('budget-amount').value);

    if (!department || !monthInput || amount <= 0) {
        showNotification("Please select a department, a valid month, and a positive budget amount.", true);
        return;
    }

    const budgetId = `${monthInput}_${department.replace(/\s+/g, '-')}`;

    const curr = getHotelSettings().currency;
    showLoadingOverlay();
    try {
        await setDoc(doc(state.db, 'budgets', budgetId), {
            department, month: monthInput, amount,
            year: monthInput.split('-')[0],
            month_num: monthInput.split('-')[1],
            updatedAt: serverTimestamp()
        }, { merge: true });
        writeAuditLog({ action: 'BUDGET_SET', entityType: 'budget', entityId: budgetId, summary: `Set ${department} ${monthInput} budget to ${formatMoney(amount, curr)}` });
        showNotification(`Budget for ${department} for ${monthInput} set to ${formatMoney(amount, curr)}.`, false);
    } catch (error) {
        console.error("Error setting budget:", error);
        showNotification("Failed to set budget.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Spark-safe rollup sync: reads only budgeted months of the current year (bounded per month),
 * calculates committed spend using computeMonthlyBudgetSpendMap(), and saves spentAmount on each budget doc.
 */
export async function handleSyncBudgetYearSpend() {
    if (!hasPermission(state.userRole, 'manage_budgets')) {
        showNotification("You don't have permission to sync budget spending totals.", true);
        return;
    }
    const currentYear = String(new Date().getFullYear());
    const yearBudgets = (state.budgetsCache || []).filter(b => b.year === currentYear && /^\d{4}-\d{2}$/.test(b.month || ''));
    if (yearBudgets.length === 0) {
        showNotification("No budgets are configured for the current year yet.", true);
        return;
    }
    const uniqueMonths = Array.from(new Set(yearBudgets.map(b => b.month))).sort();
    const cfg = getHotelSettings();
    showLoadingOverlay();
    try {
        const fetchedRequests = [];
        for (const ym of uniqueMonths) {
            const [y, m] = ym.split('-').map(Number);
            const startDate = new Date(y, m - 1, 1, 0, 0, 0, 0);
            const endDate = new Date(y, m, 0, 23, 59, 59, 999);
            const q = query(
                collection(state.db, 'requests'),
                where('createdAt', '>=', Timestamp.fromDate(startDate)),
                where('createdAt', '<=', Timestamp.fromDate(endDate)),
                orderBy('createdAt', 'desc'),
                limit(SPARK_QUERY_LIMITS.REPORTS_RANGE)
            );
            const snap = await getDocs(q);
            snap.docs.forEach(d => fetchedRequests.push({ id: d.id, ...d.data() }));
        }
        const spendMap = computeMonthlyBudgetSpendMap(fetchedRequests, cfg);
        const batch = writeBatch(state.db);
        yearBudgets.forEach(b => {
            const key = `${b.month}::${b.department}`;
            const spentAmount = spendMap.get(key) || 0;
            batch.set(doc(state.db, 'budgets', b.id), {
                spentAmount,
                spentSyncedAt: serverTimestamp(),
                spentSyncedBy: state.auth?.currentUser?.email || state.userId || 'Manager'
            }, { merge: true });
        });
        await batch.commit();
        showNotification(`Synced spend totals for ${yearBudgets.length} budget row(s) across ${uniqueMonths.length} month(s).`);
    } catch (err) {
        console.error("Error syncing yearly budget spend:", err);
        showNotification("Failed to sync budget spending totals.", true);
    } finally {
        hideLoadingOverlay();
    }
}
// ============================================================================

function getJsPdfInstance() {
    if (window.jspdf && window.jspdf.jsPDF && window.jspdf_autotable && !window.jspdf.jsPDF.API.autoTable) {
        window.jspdf.jsPDF.API.autoTable = window.jspdf_autotable;
    }
    if (!window.jspdf || !window.jspdf.jsPDF || !window.jspdf.jsPDF.API.autoTable) {
        return null;
    }
    return window.jspdf.jsPDF;
}

/**
 * Generates and downloads a branded PDF summary report.
 */
export async function downloadReportPdf() {
    if (!hasPermission(state.userRole, 'export_reports')) {
        showNotification("You don't have permission to export reports.", true);
        return;
    }
    if (!state.reportsRangeLoaded) {
        showNotification("Please select a From Date and To Date and click Load Report first.", true);
        return;
    }
    try {
        showNotification("Generating detailed PDF report...", false);
        const jsPDF = getJsPdfInstance();
        if (!jsPDF) {
            showNotification("PDF generation libraries not loaded. Please refresh the page.", true);
            return;
        }

        const cfg = getHotelSettings();
        const activeList = getFilteredReportRequests();
        const analytics = computeReportAnalytics(activeList);
        const pdf = new jsPDF('l', 'mm', 'a4');
        const margin = 12;
        const headerHeight = 25;
        const pageWidth = pdf.internal.pageSize.getWidth();
        let lastY = headerHeight;

        pdf.setFillColor(26, 54, 93);
        pdf.rect(0, 0, pageWidth, headerHeight, 'F');
        pdf.setFontSize(15);
        pdf.setTextColor(255, 255, 255);
        pdf.text(`${cfg.hotelName} — Executive Procurement & Store Report`, margin, 12);
        pdf.setFontSize(8.5);
        pdf.text(
            `Generated: ${new Date().toLocaleString()}${cfg.hotelAddress ? '  |  ' + cfg.hotelAddress : ''}  |  Records: ${analytics.totalCount} (${analytics.purchaseCount} PO / ${analytics.storeCount} Store)`,
            margin,
            19
        );

        // Executive KPI Strip
        pdf.setFillColor(244, 247, 251);
        pdf.setDrawColor(215, 223, 234);
        pdf.roundedRect(margin, lastY + 5, pageWidth - margin * 2, 16, 2, 2, 'FD');
        pdf.setFontSize(8.5);
        pdf.setTextColor(40, 52, 70);
        const varSign = analytics.varianceAmount > 0 ? '+' : '';
        pdf.text(
            `Committed Spend: ${formatMoney(analytics.totalCommittedSpend, cfg.currency)}   |   POs: ${formatMoney(analytics.poCommittedSpend, cfg.currency)}   |   Store Issues: ${formatMoney(analytics.storeCommittedSpend, cfg.currency)}   |   PO Variance vs Est: ${varSign}${formatMoney(analytics.varianceAmount, cfg.currency)} (${varSign}${analytics.variancePct}%)   |   Fulfillment: ${analytics.completionRatePct}% (${analytics.completedCount} done)`,
            margin + 4,
            lastY + 14.5
        );
        lastY += 26;

        // Period Summary Table
        if (analytics.periods.length > 0) {
            pdf.setFontSize(11);
            pdf.setTextColor(26, 54, 93);
            pdf.text("Monthly Period Breakdown", margin, lastY);
            pdf.autoTable({
                head: [['Period', 'Reqs', 'PO / Store', 'Estimated (PO)', 'Committed PO', 'Store Issues', 'Variance']],
                body: analytics.periods.map(p => [
                    p.label,
                    `${p.count} (${p.completedCount} done)`,
                    `${p.poCount} / ${p.storeCount}`,
                    formatMoney(p.estimated, cfg.currency),
                    formatMoney(p.poCommitted, cfg.currency),
                    formatMoney(p.storeCommitted, cfg.currency),
                    `${p.variance > 0 ? '+' : ''}${formatMoney(p.variance, cfg.currency)}`
                ]),
                startY: lastY + 3,
                styles: { fontSize: 8, cellPadding: 2 },
                headStyles: { fillColor: [26, 54, 93] },
                margin: { left: margin, right: margin }
            });
            lastY = pdf.lastAutoTable.finalY + 7;
        }

        // Department & Vendor Breakdown Tables
        if (analytics.departments.length > 0) {
            pdf.setFontSize(11);
            pdf.setTextColor(26, 54, 93);
            pdf.text("Spend & Volume by Department", margin, lastY);
            pdf.autoTable({
                head: [['Department', 'Requests', 'PO Spend', 'Store Value', 'Total Committed', 'Share %']],
                body: analytics.departments.map(d => [
                    d.department,
                    String(d.count),
                    formatMoney(d.poSpend, cfg.currency),
                    formatMoney(d.storeSpend, cfg.currency),
                    formatMoney(d.committedTotal, cfg.currency),
                    `${d.sharePct}%`
                ]),
                startY: lastY + 3,
                styles: { fontSize: 8, cellPadding: 2 },
                headStyles: { fillColor: [44, 82, 130] },
                margin: { left: margin, right: margin }
            });
            lastY = pdf.lastAutoTable.finalY + 7;
        }

        if (analytics.vendors.length > 0) {
            pdf.setFontSize(11);
            pdf.setTextColor(26, 54, 93);
            pdf.text("Spend Allocation by Vendor / Supplier", margin, lastY);
            pdf.autoTable({
                head: [['Vendor / Supplier', 'PO Count', 'Line Items', 'Committed Spend', 'PO Share %']],
                body: analytics.vendors.map(v => [
                    v.vendor,
                    String(v.poCount),
                    String(v.itemCount),
                    formatMoney(v.committedSpend, cfg.currency),
                    `${v.sharePct}%`
                ]),
                startY: lastY + 3,
                styles: { fontSize: 8, cellPadding: 2 },
                headStyles: { fillColor: [30, 64, 104] },
                margin: { left: margin, right: margin }
            });
            lastY = pdf.lastAutoTable.finalY + 8;
        }

        // Detailed Report Ledger
        pdf.setFontSize(11);
        pdf.setTextColor(26, 54, 93);
        pdf.text("Detailed Requests & Line-Item Ledger", margin, lastY);

        if (activeList.length === 0) {
            pdf.setFontSize(10);
            pdf.setTextColor(150, 0, 0);
            pdf.text("No requests found with current filters.", margin, lastY + 8);
        } else {
            const head = [['Date / Ref', 'Flow / Dept', 'Requester', 'Vendor(s)', 'Items & Qty Detail', 'Est. Cost', 'Actual Total', 'Status']];
            const body = activeList.map(req => {
                const isSvc = isServiceRequest(req);
                const isPO = isPurchaseRequest(req);
                const isExt = isPO || isSvc;
                const date = req.createdAt?.toDate ? req.createdAt.toDate().toLocaleDateString() : 'N/A';
                const ref = getDisplayRequestRef(req);
                const requestedBy = state.allUsersCache.find(u => u.id === req.createdBy)?.email || req.createdByEmail || 'N/A';
                const vendorsStr = isExt ? (extractRequestVendors(req).map(v => typeof v === 'string' ? v : v.name).join(', ') || 'Unassigned') : 'Central Store';
                const itemsStr = (req.items || [])
                    .map(i => `${i.name || 'Item'} (${i.quantity ?? 0}${i.originalRequestedQuantity && Number(i.originalRequestedQuantity) !== Number(i.quantity) ? `/${i.originalRequestedQuantity}` : ''} ${formatUnitLabel(i.unit || 'Each')}${i.rejectedByApprover ? ' [Rej]' : (i.notPurchased ? ' [Not Bought]' : '')})`)
                    .join('; ');
                const effective = getEffectiveRequestCost(req);
                const est = req.estimatedTotalCost !== undefined && req.estimatedTotalCost !== null ? Number(req.estimatedTotalCost) : effective;
                return [
                    `${date}\n${ref}`,
                    `${isSvc ? 'WO' : (isPO ? 'PO' : 'Store')}\n${req.department || ''}`,
                    requestedBy,
                    vendorsStr,
                    itemsStr || '-',
                    formatMoney(est, cfg.currency),
                    formatMoney(effective, cfg.currency),
                    req.status
                ];
            });
            pdf.autoTable({
                head,
                body,
                startY: lastY + 3,
                styles: { fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
                columnStyles: { 4: { cellWidth: 72 } },
                headStyles: { fillColor: [44, 82, 130] },
                margin: { left: margin, right: margin },
                didDrawPage: (data) => {
                    pdf.setFontSize(8);
                    pdf.setTextColor(140);
                    pdf.text(`${cfg.footerNote} — Page ${data.pageNumber}`, pageWidth / 2, pdf.internal.pageSize.getHeight() - 8, { align: 'center' });
                }
            });
        }

        const safeName = cfg.hotelName.replace(/[^a-z0-9]/gi, '_');
        saveJsPdfDocument(pdf, `${safeName}_Detailed_Report_${new Date().toISOString().split('T')[0]}.pdf`);
        showNotification("Detailed PDF report downloaded!");
    } catch (err) {
        console.error('PDF generation or save failed:', err);
        showNotification("PDF could not be downloaded. See console for details.", true);
    }
}

/**
 * Generates an official printable Purchase Order (Flow B) or Store Issue Slip (Flow A)
 * with signature lines for vendor orders, receiving, and internal custody audit.
 */
// Official 5-Voucher PDF Engine (SRV, SIV, PR, PO, GRN)
// ============================================================================

function renderUnicodeSubtitlePng(text, colorRgb = [255, 255, 255]) {
    if (typeof document === 'undefined' || !text) return null;
    try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        const scale = 3;
        const fontSize = 11 * scale;
        ctx.font = `600 ${fontSize}px "Nyala", "Noto Sans Ethiopic", "Ebrima", "Segoe UI", sans-serif`;
        const metrics = ctx.measureText(text);
        const w = Math.min(1200, Math.ceil(metrics.width + 12 * scale));
        const h = Math.ceil(18 * scale);
        canvas.width = w;
        canvas.height = h;
        ctx.font = `600 ${fontSize}px "Nyala", "Noto Sans Ethiopic", "Ebrima", "Segoe UI", sans-serif`;
        ctx.fillStyle = `rgb(${colorRgb[0]}, ${colorRgb[1]}, ${colorRgb[2]})`;
        ctx.textBaseline = 'middle';
        ctx.fillText(text, 2 * scale, h / 2);
        return { dataUrl: canvas.toDataURL('image/png'), widthMm: (w / scale) * 0.264583, heightMm: (h / scale) * 0.264583 };
    } catch (_) {
        return null;
    }
}

function getImageFormatFromDataUrl(dataUrl) {
    if (!dataUrl) return 'PNG';
    if (dataUrl.startsWith('data:image/jpeg')) return 'JPEG';
    if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
    return 'PNG';
}

function formatShortDate(val) {
    if (!val) return '';
    const d = val?.toDate ? val.toDate() : (val instanceof Date ? val : new Date(val));
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString();
}

function drawOfficialVoucherHeader(pdf, { cfg, palette, title, voucherCode, rightSubline, useGrnColor = false }) {
    const margin = 14;
    const pageWidth = pdf.internal.pageSize.getWidth();
    const bannerRgb = useGrnColor ? palette.grnPrimary : palette.primary;
    const bannerH = 31;

    pdf.setFillColor(...bannerRgb);
    pdf.rect(0, 0, pageWidth, bannerH, 'F');
    pdf.setFillColor(...palette.accent);
    pdf.rect(0, bannerH, pageWidth, 2.2, 'F');

    let textStartX = margin;
    if (cfg.hotelLogoDataUrl && isSafeLogoDataUrl(cfg.hotelLogoDataUrl)) {
        try {
            pdf.setFillColor(255, 255, 255);
            pdf.roundedRect(margin, 4.5, 22, 22, 2, 2, 'F');
            pdf.addImage(cfg.hotelLogoDataUrl, getImageFormatFromDataUrl(cfg.hotelLogoDataUrl), margin + 1.2, 5.7, 19.6, 19.6, undefined, 'FAST');
            textStartX = margin + 26;
        } catch (_) {
            textStartX = margin;
        }
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(15.5);
    pdf.setTextColor(255, 255, 255);
    pdf.text(String(cfg.hotelName || 'Hotel PO System').toUpperCase(), textStartX, 12);

    let subY = 18;
    if (cfg.hotelSubtitle) {
        const hasNonAscii = /[^\x20-\x7E]/.test(cfg.hotelSubtitle);
        if (hasNonAscii) {
            const img = renderUnicodeSubtitlePng(cfg.hotelSubtitle, [250, 232, 182]);
            if (img) {
                const maxW = 82;
                const drawW = Math.min(maxW, img.widthMm);
                const drawH = drawW * (img.heightMm / img.widthMm);
                pdf.addImage(img.dataUrl, 'PNG', textStartX - 0.5, 13.5, drawW, drawH);
                subY = 23.5;
            }
        } else {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(9);
            pdf.setTextColor(250, 232, 182);
            pdf.text(cfg.hotelSubtitle, textStartX, 17.5);
            subY = 23;
        }
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(10.5);
    pdf.setTextColor(255, 255, 255);
    pdf.text(title, textStartX, Math.min(27, subY + 2));

    let rightX = pageWidth - margin;
    const qrDataUrl = generateQrDataUrl(buildVerifyQrUrl(voucherCode, 'ref'));
    if (qrDataUrl) {
        try {
            pdf.setFillColor(255, 255, 255);
            pdf.roundedRect(pageWidth - margin - 19, 6, 19, 19, 1.5, 1.5, 'F');
            pdf.addImage(qrDataUrl, 'PNG', pageWidth - margin - 18, 7, 17, 17, undefined, 'FAST');
            rightX = pageWidth - margin - 22;
        } catch (_) {
            rightX = pageWidth - margin;
        }
    }

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(255, 255, 255);
    pdf.text(voucherCode, rightX, 12.5, { align: 'right' });
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(240, 240, 240);
    if (rightSubline) {
        pdf.text(rightSubline, rightX, 18.5, { align: 'right' });
    }
    if (cfg.hotelAddress) {
        pdf.text(String(cfg.hotelAddress).slice(0, 48), rightX, 25, { align: 'right' });
    }
    pdf.setTextColor(40);
    return bannerH + 7;
}

function drawRejectedItemsSection(pdf, req, cursorY, margin) {
    if (!Array.isArray(req.rejectedItems) || req.rejectedItems.length === 0) return cursorY;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(180, 35, 35);
    pdf.text(`Pinned-Out / Rejected Items (${req.rejectedItems.length}):`, margin, cursorY);
    pdf.autoTable({
        head: [['Rejected Item', 'Qty', 'Unit', 'Reason']],
        body: req.rejectedItems.map(r => [r.name || '', Number(r.quantity || 0), r.unit || 'Each', r.rejectedReason || 'Excluded by Approver']),
        startY: cursorY + 2.5,
        headStyles: { fillColor: [180, 35, 35], fontSize: 7.5 },
        styles: { fontSize: 7.5, cellPadding: 2 },
        margin: { left: margin, right: margin }
    });
    return pdf.lastAutoTable.finalY + 5;
}

function ensureVoucherPageSpace(pdf, cursorY, neededMm = 36) {
    const maxY = pdf.internal.pageSize.getHeight() - 16;
    if (cursorY + neededMm > maxY) {
        pdf.addPage();
        return 18;
    }
    return cursorY;
}

function drawVoucherSignatures(pdf, sigs, cursorY, palette, { withDateLine = false } = {}) {
    const margin = 14;
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const sigBlockHeight = withDateLine ? 28 : 22;
    let y = ensureVoucherPageSpace(pdf, cursorY + 12, sigBlockHeight + 10);
    y = Math.max(y, pageHeight - (withDateLine ? 46 : 40));

    const colW = (pageWidth - margin * 2) / sigs.length;
    sigs.forEach((sig, idx) => {
        const x1 = margin + idx * colW + 2;
        const x2 = margin + (idx + 1) * colW - 2;
        const mid = (x1 + x2) / 2;

        if (sig.stamp) {
            pdf.setFont('helvetica', 'italic');
            pdf.setFontSize(6.5);
            pdf.setTextColor(70);
            pdf.text(String(sig.stamp).slice(0, 28), mid, y - 2, { align: 'center' });
        }
        pdf.setDrawColor(120);
        pdf.setLineWidth(0.3);
        pdf.line(x1, y, x2, y);

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.2);
        pdf.setTextColor(...palette.primary);
        pdf.text(sig.label, mid, y + 4, { align: 'center' });

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(6.3);
        pdf.setTextColor(130);
        pdf.text(withDateLine ? 'Date: _______________' : 'Signature & Date', mid, y + 8.5, { align: 'center' });
    });

    // Bottom accent strip & footer
    pdf.setFillColor(...palette.accent);
    pdf.rect(0, pageHeight - 12.5, pageWidth, 1.2, 'F');
}

function drawVoucherFooter(pdf, cfg, label) {
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const pageCount = pdf.internal.getNumberOfPages();
    for (let p = 1; p <= pageCount; p++) {
        pdf.setPage(p);
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.3);
        pdf.setTextColor(120);
        pdf.text(`${cfg.footerNote} — ${label} generated ${new Date().toLocaleString()} (Page ${p}/${pageCount})`, pageWidth / 2, pageHeight - 6, { align: 'center' });
    }
}

function resolveRequestRowItemCode(it) {
    const inv = findInventoryItem(it);
    return formatItemCode(inv, it);
}

/**
 * Voucher 1: Store Requisition Voucher (SRV) — Flow A request & approval stage.
 */
export function downloadSrvPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) { showNotification("Request details not found.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF generation libraries not loaded. Please refresh the page.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const srvNo = getDisplayVoucherCode(req, 'SRV');

        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'STORE REQUISITION VOUCHER (SRV)',
            voucherCode: srvNo,
            rightSubline: `Status: ${req.status || 'Pending'}`
        });

        const metaRows = [
            ['Voucher No.:', srvNo, 'Date:', formatShortDate(req.createdAt) || 'N/A'],
            ['Department:', req.department || 'N/A', 'Required Date:', req.requiredBy || 'N/A'],
            ['Requested By:', req.createdByEmail || 'N/A', 'Priority:', req.priority || 'Normal']
        ];
        if (req.purpose) metaRows.push(['Purpose:', { content: req.purpose, colSpan: 3 }]);

        pdf.autoTable({
            body: metaRows, startY: y, theme: 'grid',
            styles: { fontSize: 8.2, cellPadding: 2.3 },
            columnStyles: {
                0: { fontStyle: 'bold', fillColor: palette.tint, cellWidth: 28 },
                1: { cellWidth: 63 },
                2: { fontStyle: 'bold', fillColor: palette.tint, cellWidth: 28 },
                3: { cellWidth: 63 }
            },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 6;

        const isApprovedOrMore = !['Pending', 'Rejected', 'Cancelled'].includes(req.status);
        const body = (req.items || []).map((it, idx) => {
            const reqQty = Number(it.originalRequestedQuantity ?? it.quantity ?? 0);
            const appQty = isApprovedOrMore ? Number(it.quantity || 0) : '';
            return [idx + 1, resolveRequestRowItemCode(it), `${it.name || ''}${it.specification ? `\n(${it.specification})` : ''}`, it.unit || 'Each', reqQty, appQty, it.notes || ''];
        });
        pdf.autoTable({
            head: [['No.', 'Item Code', 'Description', 'Unit', 'Qty Req.', 'Qty Appr.', 'Remarks']],
            body, startY: y, theme: 'grid',
            headStyles: { fillColor: palette.secondary, fontSize: 8, textColor: [255, 255, 255] },
            styles: { fontSize: 8, cellPadding: 2.2 },
            columnStyles: {
                0: { halign: 'center', cellWidth: 9 },
                1: { halign: 'center', cellWidth: 20, font: 'courier' },
                3: { halign: 'center', cellWidth: 16 },
                4: { halign: 'center', cellWidth: 18 },
                5: { halign: 'center', cellWidth: 18, fontStyle: 'bold' },
                6: { cellWidth: 32 }
            },
            margin: { left: margin, right: margin }
        });
        y = drawRejectedItemsSection(pdf, req, pdf.lastAutoTable.finalY + 5, margin);

        if (req.notes || req.approvalNotes) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8);
            pdf.setTextColor(70);
            if (req.notes) { pdf.text(`Notes: ${req.notes}`, margin, y, { maxWidth: 182 }); y += 6; }
            if (req.approvalNotes) { pdf.text(`Approver Notes: ${req.approvalNotes}`, margin, y, { maxWidth: 182 }); y += 6; }
        }

        const approverStamp = req.processedByEmail ? `${req.processedByEmail.split('@')[0]} (${formatShortDate(req.processedAt)})` : '';
        drawVoucherSignatures(pdf, [
            { label: 'Requested By', stamp: req.createdByEmail ? req.createdByEmail.split('@')[0] : '' },
            { label: 'Department Head', stamp: '' },
            { label: 'Storekeeper', stamp: req.lastIssuedByEmail ? req.lastIssuedByEmail.split('@')[0] : '' },
            { label: `Approved By`, stamp: approverStamp }
        ], y, palette);
        drawVoucherFooter(pdf, cfg, 'SRV');
        saveJsPdfDocument(pdf, `SRV_${srvNo.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("Store Requisition Voucher (SRV) PDF downloaded!");
    } catch (err) {
        console.error('SRV PDF error:', err);
        showNotification("Could not generate SRV PDF.", true);
    }
}

/**
 * Voucher 2: Store Issue Voucher (SIV) — Flow A physical issuance stage linked to SRV.
 */
export function downloadSivPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) { showNotification("Request details not found.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF generation libraries not loaded. Please refresh the page.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const pageWidth = pdf.internal.pageSize.getWidth();
        const sivNo = getDisplayVoucherCode(req, 'SIV');
        const srvNo = getDisplayVoucherCode(req, 'SRV');

        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'STORE ISSUE VOUCHER (SIV)',
            voucherCode: sivNo,
            rightSubline: `Linked SRV: ${srvNo}`,
            useGrnColor: true
        });

        pdf.autoTable({
            body: [
                ['Voucher No.:', sivNo, 'Date Issued:', formatShortDate(req.lastIssuedAt) || new Date().toLocaleDateString()],
                ['SRV No.:', srvNo, 'Department:', req.department || 'N/A'],
                ['Issued By:', req.lastIssuedByEmail || 'Storekeeper', 'Issued To:', req.lastIssuedRecipient || req.createdByEmail || 'N/A']
            ],
            startY: y, theme: 'grid',
            styles: { fontSize: 8.2, cellPadding: 2.3 },
            columnStyles: {
                0: { fontStyle: 'bold', fillColor: palette.grnTint, cellWidth: 28 },
                1: { cellWidth: 63 },
                2: { fontStyle: 'bold', fillColor: palette.grnTint, cellWidth: 28 },
                3: { cellWidth: 63 }
            },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 6;

        let totalIssuedValue = 0;
        const body = (req.items || []).map((it, idx) => {
            const issued = Number(it.issuedQuantity || 0);
            const unitCost = Number((Number(it.actualPrice || 0) > 0 ? it.actualPrice : it.price) || 0);
            const lineCost = roundQty(issued * unitCost, 2);
            totalIssuedValue += lineCost;
            return [idx + 1, resolveRequestRowItemCode(it), `${it.name || ''}${it.specification ? `\n(${it.specification})` : ''}`, it.unit || 'Each', issued, formatMoney(unitCost, cfg.currency), formatMoney(lineCost, cfg.currency)];
        });
        pdf.autoTable({
            head: [['No.', 'Item Code', 'Description', 'Unit', 'Qty Issued', 'Unit Cost', 'Total Cost']],
            body, startY: y, theme: 'grid',
            headStyles: { fillColor: palette.grnPrimary, fontSize: 8, textColor: [255, 255, 255] },
            styles: { fontSize: 8, cellPadding: 2.2 },
            columnStyles: {
                0: { halign: 'center', cellWidth: 9 },
                1: { halign: 'center', cellWidth: 20, font: 'courier' },
                3: { halign: 'center', cellWidth: 16 },
                4: { halign: 'center', cellWidth: 20, fontStyle: 'bold' },
                5: { halign: 'right', cellWidth: 27 },
                6: { halign: 'right', cellWidth: 28, fontStyle: 'bold' }
            },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 6;

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10.5);
        pdf.setTextColor(...palette.grnPrimary);
        pdf.text(`Total Issued Value: ${formatMoney(roundQty(totalIssuedValue, 2), cfg.currency)}`, pageWidth - margin, y, { align: 'right' });
        y += 7;

        const remarks = [req.purpose ? `Purpose: ${req.purpose}` : '', req.notes ? `Notes: ${req.notes}` : ''].filter(Boolean).join(' | ');
        pdf.setDrawColor(200);
        pdf.setFillColor(250, 250, 250);
        pdf.rect(margin, y, pageWidth - margin * 2, 16, 'FD');
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.5);
        pdf.setTextColor(90);
        pdf.text('Remarks:', margin + 3, y + 4.5);
        pdf.setFont('helvetica', 'normal');
        if (remarks) pdf.text(remarks, margin + 3, y + 9.5, { maxWidth: pageWidth - margin * 2 - 6 });
        y += 20;

        drawVoucherSignatures(pdf, [
            { label: 'Issued By', stamp: req.lastIssuedByEmail ? req.lastIssuedByEmail.split('@')[0] : '' },
            { label: 'Received By', stamp: req.lastIssuedRecipient || '' },
            { label: 'Verified By', stamp: '' },
            { label: 'Approved By', stamp: req.processedByEmail ? req.processedByEmail.split('@')[0] : '' }
        ], y, palette, { withDateLine: true });
        drawVoucherFooter(pdf, cfg, 'SIV');
        saveJsPdfDocument(pdf, `SIV_${sivNo.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("Store Issue Voucher (SIV) PDF downloaded!");
    } catch (err) {
        console.error('SIV PDF error:', err);
        showNotification("Could not generate SIV PDF.", true);
    }
}

/**
 * Voucher 3: Purchase Requisition Voucher (PR) — Flow B internal request & GM sign-off stage.
 */
export function downloadPrPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) { showNotification("Request details not found.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF generation libraries not loaded. Please refresh the page.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const pageWidth = pdf.internal.pageSize.getWidth();
        const prNo = getDisplayVoucherCode(req, 'PR');

        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'PURCHASE REQUISITION VOUCHER (PR)',
            voucherCode: prNo,
            rightSubline: `Status: ${req.status || 'Pending'}`
        });

        const metaRows = [
            ['PR No.:', prNo, 'Date:', formatShortDate(req.createdAt) || 'N/A'],
            ['Department:', req.department || 'N/A', 'Required Date:', req.requiredBy || 'N/A'],
            ['Requested By:', req.createdByEmail || 'N/A', 'Priority:', req.priority || 'Normal'],
            ['Purpose:', { content: req.purpose || req.notes || '—', colSpan: 3 }]
        ];
        pdf.autoTable({
            body: metaRows, startY: y, theme: 'grid',
            styles: { fontSize: 8.2, cellPadding: 2.3 },
            columnStyles: {
                0: { fontStyle: 'bold', fillColor: palette.tint, cellWidth: 28 },
                1: { cellWidth: 63 },
                2: { fontStyle: 'bold', fillColor: palette.tint, cellWidth: 28 },
                3: { cellWidth: 63 }
            },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 6;

        let estSubtotal = 0;
        const body = (req.items || []).map((it, idx) => {
            const qty = Number(it.originalRequestedQuantity ?? it.quantity ?? 0);
            const isUnknown = (Boolean(it.priceUnknown) || Boolean(it.wasPriceUnknown)) && (it.estimatedPrice === null || it.estimatedPrice === undefined);
            const estUnit = isUnknown ? 0 : Number(it.estimatedPrice ?? it.price ?? 0);
            const estLine = isUnknown ? 0 : roundQty(qty * estUnit, 2);
            estSubtotal += estLine;
            return [
                idx + 1,
                resolveRequestRowItemCode(it),
                it.name || '',
                it.specification || '—',
                it.originalUnit || it.unit || 'Each',
                qty,
                isUnknown ? 'Quote TBD' : formatMoney(estUnit, cfg.currency),
                isUnknown ? 'TBD' : formatMoney(estLine, cfg.currency)
            ];
        });
        pdf.autoTable({
            head: [['No.', 'Code', 'Description', 'Specification', 'Unit', 'Qty', 'Est. Unit Price', 'Est. Total']],
            body, startY: y, theme: 'grid',
            headStyles: { fillColor: palette.secondary, fontSize: 7.7, textColor: [255, 255, 255] },
            styles: { fontSize: 7.7, cellPadding: 2.1 },
            columnStyles: {
                0: { halign: 'center', cellWidth: 8 },
                1: { halign: 'center', cellWidth: 16, font: 'courier' },
                3: { cellWidth: 32 },
                4: { halign: 'center', cellWidth: 15 },
                5: { halign: 'center', cellWidth: 13 },
                6: { halign: 'right', cellWidth: 25 },
                7: { halign: 'right', cellWidth: 26, fontStyle: 'bold' }
            },
            margin: { left: margin, right: margin }
        });
        y = drawRejectedItemsSection(pdf, req, pdf.lastAutoTable.finalY + 5, margin);

        const estTotal = req.estimatedTotalCost !== undefined ? Number(req.estimatedTotalCost) : roundQty(estSubtotal, 2);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(10.5);
        pdf.setTextColor(...palette.primary);
        const totalLabel = (req.hasUnquotedItems && estTotal <= 0) ? 'Quote TBD' : `${formatMoney(estTotal, cfg.currency)}${req.hasUnquotedItems ? ' + Quote TBD' : ''}`;
        pdf.text(`Estimated Total: ${totalLabel}`, pageWidth - margin, y + 1, { align: 'right' });
        y += 8;

        if (req.notes && req.notes !== req.purpose) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8);
            pdf.setTextColor(70);
            pdf.text(`Notes: ${req.notes}`, margin, y, { maxWidth: 182 });
            y += 6;
        }

        drawVoucherSignatures(pdf, [
            { label: 'Requested By', stamp: req.createdByEmail ? req.createdByEmail.split('@')[0] : '' },
            { label: 'Dept. Head', stamp: '' },
            { label: 'Procurement', stamp: req.orderedByEmail ? req.orderedByEmail.split('@')[0] : '' },
            { label: 'Finance', stamp: '' },
            { label: 'General Manager', stamp: req.processedByEmail ? `${req.processedByEmail.split('@')[0]}` : '' }
        ], y, palette);
        drawVoucherFooter(pdf, cfg, 'PR');
        saveJsPdfDocument(pdf, `PR_${prNo.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("Purchase Requisition Voucher (PR) PDF downloaded!");
    } catch (err) {
        console.error('PR PDF error:', err);
        showNotification("Could not generate PR PDF.", true);
    }
}

/**
 * Voucher 4: Purchase Order Voucher (PO) — Flow B official vendor order linked to PR.
 */
export function downloadPoPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) { showNotification("Purchase Order details not found.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF generation libraries not loaded. Please refresh the page.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const pageWidth = pdf.internal.pageSize.getWidth();
        const poNo = getDisplayVoucherCode(req, 'PO');
        const prNo = getDisplayVoucherCode(req, 'PR');
        const vendorsList = extractRequestVendors(req);
        const normTerms = normalizePaymentTerm(req.paymentTerms);
        const termsLabel = (Boolean(req.isCreditPurchase) || isCreditPaymentTerm(normTerms)) ? `${normTerms} [CREDIT]` : normTerms;

        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'PURCHASE ORDER VOUCHER (PO)',
            voucherCode: poNo,
            rightSubline: `Linked PR: ${prNo} | ${req.status || 'Ordered'}`
        });

        const metaRows = [
            ['PO No.:', poNo, 'Date:', formatShortDate(req.orderedAt || req.createdAt) || 'N/A'],
            ['PR No.:', prNo, 'Vendor Name:', req.supplier || vendorsList.map(v => v.name).join(', ') || 'TBD'],
            ['Vendor TIN:', req.supplierTin || 'N/A', 'Payment Terms:', termsLabel],
            ['Delivery Terms:', req.deliveryTerms || (req.expectedDeliveryDate ? `Deliver by ${req.expectedDeliveryDate}` : 'TBD'), 'Order / Quote #:', req.orderRef || 'N/A'],
            ['Department:', req.department || 'Store', 'Required Date:', req.requiredBy || 'N/A']
        ];
        pdf.autoTable({
            body: metaRows, startY: y, theme: 'grid',
            styles: { fontSize: 8.1, cellPadding: 2.2 },
            columnStyles: {
                0: { fontStyle: 'bold', fillColor: palette.tint, cellWidth: 28 },
                1: { cellWidth: 63 },
                2: { fontStyle: 'bold', fillColor: palette.tint, cellWidth: 28 },
                3: { cellWidth: 63 }
            },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 6;

        const body = (req.items || []).map((it, idx) => {
            const qty = Number(it.quantity || 0);
            const unitPrice = Number((Number(it.actualPrice || 0) > 0 ? it.actualPrice : it.price) || 0);
            const isUnknown = Boolean(it.priceUnknown) && unitPrice <= 0;
            const desc = `${it.name || ''}${it.specification ? `\n(${it.specification})` : ''}${it.notPurchased ? ' [Not Bought]' : ''}`;
            return [
                idx + 1,
                resolveRequestRowItemCode(it),
                desc,
                it.notPurchased ? '—' : (it.supplier || req.supplier || 'TBD'),
                it.unit || 'Each',
                qty,
                isUnknown ? 'Quote TBD' : formatMoney(unitPrice, cfg.currency),
                isUnknown ? 'TBD' : formatMoney(it.notPurchased ? 0 : roundQty(unitPrice * qty, 2), cfg.currency)
            ];
        });
        pdf.autoTable({
            head: [['No.', 'Code', 'Description', 'Vendor', 'Unit', 'Qty', 'Unit Price', 'Total']],
            body, startY: y, theme: 'grid',
            headStyles: { fillColor: palette.secondary, fontSize: 7.7, textColor: [255, 255, 255] },
            styles: { fontSize: 7.7, cellPadding: 2.1 },
            columnStyles: {
                0: { halign: 'center', cellWidth: 8 },
                1: { halign: 'center', cellWidth: 16, font: 'courier' },
                3: { cellWidth: 28 },
                4: { halign: 'center', cellWidth: 15 },
                5: { halign: 'center', cellWidth: 13 },
                6: { halign: 'right', cellWidth: 24 },
                7: { halign: 'right', cellWidth: 25, fontStyle: 'bold' }
            },
            margin: { left: margin, right: margin }
        });
        y = drawRejectedItemsSection(pdf, req, pdf.lastAutoTable.finalY + 5, margin);

        const effectiveTotal = getEffectiveRequestCost(req);
        const subtotal = Number(req.actualSubtotalCost ?? req.subtotalCost ?? effectiveTotal);
        const discount = Number(req.discountAmount || 0);
        const taxRate = Number(req.taxRate || 0);
        const taxAmount = Number(req.actualTaxAmount ?? req.taxAmount ?? 0);

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.8);
        pdf.setTextColor(60);
        pdf.text(`Subtotal: ${formatMoney(subtotal, cfg.currency)}`, pageWidth - margin, y, { align: 'right' }); y += 4.8;
        if (discount > 0) {
            pdf.text(`Discount: -${formatMoney(discount, cfg.currency)}`, pageWidth - margin, y, { align: 'right' }); y += 4.8;
        }
        if (taxRate > 0) {
            pdf.text(`${req.taxLabel || 'VAT'} (${taxRate}%${req.taxIncluded ? ' Incl.' : ''}): ${formatMoney(taxAmount, cfg.currency)}${req.taxIncluded ? ' (incl.)' : ''}`, pageWidth - margin, y, { align: 'right' });
            y += 5;
        }
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.setTextColor(...palette.primary);
        const grandLabel = (req.hasUnquotedItems && effectiveTotal <= 0) ? 'Quote TBD' : `${formatMoney(effectiveTotal, cfg.currency)}${req.hasUnquotedItems ? ' + Quote TBD' : ''}`;
        pdf.text(`Grand Total: ${grandLabel}`, pageWidth - margin, y + 1, { align: 'right' });
        y += 6.5;
        const poPay = computePaymentSummary(req);
        if (poPay.whtAmount > 0) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8.8);
            pdf.setTextColor(15, 118, 110);
            pdf.text(`Less WHT (${poPay.whtRate}% pre-VAT): -${formatMoney(poPay.whtAmount, cfg.currency)}`, pageWidth - margin, y, { align: 'right' }); y += 4.8;
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(9.6);
            pdf.text(`Net Payable to Vendor: ${formatMoney(poPay.netPayable, cfg.currency)}`, pageWidth - margin, y, { align: 'right' }); y += 6;
        } else {
            y += 1.5;
        }

        if (req.purchasingNotes || req.amendmentReason || req.approvalNotes) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(7.8);
            pdf.setTextColor(70);
            if (req.purchasingNotes) { pdf.text(`Purchasing Notes: ${req.purchasingNotes}`, margin, y, { maxWidth: 182 }); y += 5; }
            if (req.amendmentReason) { pdf.text(`Amendment Note: ${req.amendmentReason}`, margin, y, { maxWidth: 182 }); y += 5; }
            if (req.approvalNotes) { pdf.text(`Approval Note: ${req.approvalNotes}`, margin, y, { maxWidth: 182 }); y += 5; }
        }

        drawVoucherSignatures(pdf, [
            { label: 'Prepared By', stamp: req.orderedByEmail ? req.orderedByEmail.split('@')[0] : '' },
            { label: 'Finance', stamp: '' },
            { label: 'Approved By', stamp: req.processedByEmail ? req.processedByEmail.split('@')[0] : '' },
            { label: 'Vendor Acceptance', stamp: '' }
        ], y, palette);
        drawVoucherFooter(pdf, cfg, 'PO');
        saveJsPdfDocument(pdf, `PO_${poNo.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("Purchase Order Voucher (PO) PDF downloaded!");
    } catch (err) {
        console.error('PO PDF error:', err);
        showNotification("Could not generate PO PDF.", true);
    }
}

/**
 * Smart shortcut kept for compact table action buttons (Reports ledger, etc.).
 * Dispatches to the exact official voucher matching the request's type & stage.
 */
export async function handleCompleteServiceSubmit(e) {
    e.preventDefault();
    const reqId = document.getElementById('svc-complete-id')?.value || '';
    const completionDate = document.getElementById('svc-completion-date')?.value || getLocalDateIsoString();
    const technicianName = (document.getElementById('svc-technician-name')?.value || '').trim();
    const workPerformed = (document.getElementById('svc-work-performed')?.value || '').trim();
    const actualTotalCost = Math.max(0, roundQty(parseFloat(document.getElementById('svc-actual-cost')?.value) || 0, 2));
    const invoiceRef = (document.getElementById('svc-invoice-ref')?.value || '').trim();
    const nextServiceDue = (document.getElementById('svc-next-due')?.value || '').trim();
    const nextMileage = (document.getElementById('svc-next-mileage')?.value || '').trim();
    const warrantyNote = (document.getElementById('svc-warranty-note')?.value || '').trim();

    if (!reqId || !technicianName || !workPerformed) {
        showNotification("Please enter technician/provider name and work performed.", true);
        return;
    }

    const reqRef = doc(state.db, 'requests', reqId);
    showLoadingOverlay();
    try {
        const res = await runTransaction(state.db, async (tx) => {
            const snap = await tx.get(reqRef);
            if (!snap.exists()) throw new ValidationError("Service order not found.");
            const data = snap.data();
            if (!isServiceRequest(data)) throw new ValidationError("This record is not a Service Order.");
            if (data.status !== 'Ordered') throw new ValidationError(`Service Order is "${data.status}" and cannot be completed now.`);
            const canComplete = data.createdBy === state.userId || hasPermission(state.userRole, 'complete_service_orders');
            if (!canComplete) throw new ValidationError("You don't have permission to complete this Service Order.");

            const estTotal = Number(data.estimatedTotalCost ?? data.totalCost ?? 0);
            const variance = roundQty(actualTotalCost - estTotal, 2);
            const userEmail = state.auth?.currentUser?.email || normalizeRole(state.userRole);
            const patch = {
                status: 'Completed',
                completionDate,
                technicianName,
                workPerformed,
                invoiceRef,
                warrantyNote,
                nextServiceDue,
                nextMileage,
                actualTotalCost,
                priceVarianceAmount: variance,
                hasPriceVariance: Math.abs(variance) > 0.01,
                completedAt: serverTimestamp(),
                completedBy: state.userId || '',
                completedByEmail: userEmail,
                isCreditPurchase: Boolean(data.isCreditPurchase) || isCreditPaymentTerm(data.paymentTerms),
                paymentStatus: data.paymentStatus || 'Unpaid',
                paymentDueDate: data.paymentDueDate || computePaymentDueDateIso(completionDate, data.paymentTerms)
            };
            tx.set(reqRef, patch, { merge: true });
            return { data, patch, variance, estTotal };
        });

        hideCompleteServiceModal();
        patchRequestInCaches(reqId, {
            status: 'Completed',
            completionDate, technicianName, workPerformed, invoiceRef, warrantyNote,
            nextServiceDue, nextMileage, actualTotalCost,
            priceVarianceAmount: res.variance,
            paymentStatus: res.patch.paymentStatus,
            paymentDueDate: res.patch.paymentDueDate
        });
        renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
        renderUnpaidCreditsBanner(state.allRequestsCache);
        renderServiceRenewalsBanner(state.allRequestsCache);
        showNotification(`Service Order ${getDisplayRequestRef({ id: reqId, ...res.data })} completed! Job Completion Certificate (JCC) is ready.`);

        await createInAppNotification({
            recipientRole: 'Finance Manager',
            recipientRoles: ['Finance Manager', 'General Manager'],
            title: `Service Completed (${getDisplayRequestRef({ id: reqId, ...res.data })})`,
            message: `${res.data.serviceCategory || 'Service'} for ${res.data.assetReference || res.data.department || 'Hotel'} completed by ${technicianName}. Final invoice: ${formatMoney(actualTotalCost, getHotelSettings().currency)}${nextServiceDue ? ` • Next due: ${nextServiceDue}` : ''}.`,
            type: 'completed',
            requestId: reqId,
            requestType: 'service',
            department: res.data.department || ''
        });
    } catch (err) {
        console.error('Complete service error:', err);
        showNotification(err instanceof ValidationError ? err.message : "Could not complete service order.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export function downloadWoPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) { showNotification("Service Order details not found.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF generation libraries not loaded. Please refresh the page.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const pageWidth = pdf.internal.pageSize.getWidth();
        const woNo = getDisplayVoucherCode(req, 'WO');
        const normTerms = normalizePaymentTerm(req.paymentTerms);
        const termsLabel = (Boolean(req.isCreditPurchase) || isCreditPaymentTerm(normTerms)) ? `${normTerms} [CREDIT]` : normTerms;

        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'SERVICE / MAINTENANCE WORK ORDER (WO)',
            voucherCode: woNo,
            rightSubline: `Status: ${req.status || 'Pending'}`
        });

        const metaRows = [
            ['Work Order No.:', woNo, 'Date:', formatShortDate(req.createdAt) || 'N/A'],
            ['Department:', req.department || 'N/A', 'Required Date:', req.requiredBy || 'N/A'],
            ['Service Category:', req.serviceCategory || 'N/A', 'Service Type:', req.serviceType || 'N/A'],
        ['Asset / Ref:', req.assetReference || 'N/A', 'Meter / Renewal:', [req.currentMileage, req.nextServiceDue ? `Due ${req.nextServiceDue}` : ''].filter(Boolean).join(' • ') || 'N/A'],
        ['Service Provider:', req.supplier || 'TBD', 'Payment Terms:', termsLabel],
        ['Inclusions / Scope:', { content: req.inclusions || '—', colSpan: 3 }],
        ['Purpose:', { content: req.purpose || req.notes || '—', colSpan: 3 }]
        ];
        pdf.autoTable({
            body: metaRows, startY: y, theme: 'grid',
            styles: { fontSize: 8.1, cellPadding: 2.2 },
            columnStyles: {
                0: { fontStyle: 'bold', fillColor: palette.tint, cellWidth: 30 },
                1: { cellWidth: 61 },
                2: { fontStyle: 'bold', fillColor: palette.tint, cellWidth: 30 },
                3: { cellWidth: 61 }
            },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 6;

        const body = (req.items || []).map((it, idx) => {
            const qty = Number(it.quantity || 0);
            const p = Number((Number(it.actualPrice || 0) > 0 ? it.actualPrice : it.price) || 0);
            const isUnknown = Boolean(it.priceUnknown) && p <= 0;
            return [idx + 1, `${it.name || ''}${it.specification ? `\n(${it.specification})` : ''}`, it.unit || 'Service', qty, isUnknown ? 'Quote TBD' : formatMoney(p, cfg.currency), isUnknown ? 'TBD' : formatMoney(roundQty(qty * p, 2), cfg.currency)];
        });
        pdf.autoTable({
            head: [['No.', 'Scope of Work / Service Description', 'Unit', 'Qty', 'Unit Price', 'Total']],
            body, startY: y, theme: 'grid',
            headStyles: { fillColor: palette.secondary, fontSize: 8, textColor: [255, 255, 255] },
            styles: { fontSize: 8, cellPadding: 2.2 },
            columnStyles: {
                0: { halign: 'center', cellWidth: 9 },
                2: { halign: 'center', cellWidth: 18 },
                3: { halign: 'center', cellWidth: 14 },
                4: { halign: 'right', cellWidth: 26 },
                5: { halign: 'right', cellWidth: 27, fontStyle: 'bold' }
            },
            margin: { left: margin, right: margin }
        });
        y = drawRejectedItemsSection(pdf, req, pdf.lastAutoTable.finalY + 5, margin);

        const effectiveTotal = getEffectiveRequestCost(req);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.setTextColor(...palette.primary);
        pdf.text(`Grand Total: ${formatMoney(effectiveTotal, cfg.currency)}`, pageWidth - margin, y + 1, { align: 'right' });
        y += 6.5;
        const woPay = computePaymentSummary(req);
        if (woPay.whtAmount > 0) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8.8);
            pdf.setTextColor(15, 118, 110);
            pdf.text(`Less WHT (${woPay.whtRate}% pre-VAT): -${formatMoney(woPay.whtAmount, cfg.currency)}`, pageWidth - margin, y, { align: 'right' }); y += 4.8;
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(9.6);
            pdf.text(`Net Payable to Provider: ${formatMoney(woPay.netPayable, cfg.currency)}`, pageWidth - margin, y, { align: 'right' }); y += 6;
        } else {
            y += 1.5;
        }

        drawVoucherSignatures(pdf, [
            { label: 'Requested By', stamp: req.createdByEmail ? req.createdByEmail.split('@')[0] : '' },
            { label: 'Procurement', stamp: req.orderedByEmail ? req.orderedByEmail.split('@')[0] : '' },
            { label: 'Finance', stamp: '' },
            { label: 'General Manager', stamp: req.processedByEmail ? req.processedByEmail.split('@')[0] : '' }
        ], y, palette);
        drawVoucherFooter(pdf, cfg, 'WO');
        saveJsPdfDocument(pdf, `WO_${woNo.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("Service Work Order (WO) PDF downloaded!");
    } catch (err) {
        console.error('WO PDF error:', err);
        showNotification("Could not generate WO PDF.", true);
    }
}

export function downloadJccPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) { showNotification("Service Order details not found.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF generation libraries not loaded. Please refresh the page.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const pageWidth = pdf.internal.pageSize.getWidth();
        const jccNo = getDisplayVoucherCode(req, 'JCC');
        const woNo = getDisplayVoucherCode(req, 'WO');

        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'JOB COMPLETION CERTIFICATE (JCC)',
            voucherCode: jccNo,
            rightSubline: `Linked WO: ${woNo} | ${req.status || 'Completed'}`,
            useGrnColor: true
        });

        pdf.autoTable({
            body: [
                ['Certificate No.:', jccNo, 'Completion Date:', req.completionDate || formatShortDate(req.completedAt) || 'N/A'],
                ['Work Order No.:', woNo, 'Department:', req.department || 'N/A'],
                ['Service Category:', req.serviceCategory || 'N/A', 'Service Type:', req.serviceType || 'N/A'],
                ['Asset / Ref:', req.assetReference || 'N/A', 'Service Provider:', req.supplier || req.technicianName || 'N/A'],
                ['Technician / Rep:', req.technicianName || 'N/A', 'Invoice / Card #:', req.invoiceRef || 'N/A'],
                ['Next Service Due:', req.nextServiceDue || 'None set', 'Next Meter / Warranty:', [req.nextMileage, req.warrantyNote].filter(Boolean).join(' • ') || '—']
            ],
            startY: y, theme: 'grid',
            styles: { fontSize: 8.1, cellPadding: 2.2 },
            columnStyles: {
                0: { fontStyle: 'bold', fillColor: palette.grnTint, cellWidth: 32 },
                1: { cellWidth: 59 },
                2: { fontStyle: 'bold', fillColor: palette.grnTint, cellWidth: 32 },
                3: { cellWidth: 59 }
            },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 6;

        pdf.setDrawColor(190);
        pdf.setFillColor(248, 250, 249);
        pdf.rect(margin, y, pageWidth - margin * 2, 26, 'FD');
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(8.2);
        pdf.setTextColor(...palette.grnPrimary);
        pdf.text('Work Performed / Completion Summary:', margin + 3, y + 5);
        pdf.setFont('helvetica', 'normal');
        pdf.setTextColor(40);
        pdf.text(req.workPerformed || req.notes || 'Service completed as ordered.', margin + 3, y + 11, { maxWidth: pageWidth - margin * 2 - 6 });
        y += 32;

        const finalTotal = getEffectiveRequestCost(req);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.setTextColor(...palette.grnPrimary);
        pdf.text(`Final Certified Invoice Amount: ${formatMoney(finalTotal, cfg.currency)}`, pageWidth - margin, y, { align: 'right' });
        y += 10;

        drawVoucherSignatures(pdf, [
            { label: 'Technician / Vendor', stamp: req.technicianName || '' },
            { label: 'Requesting Dept', stamp: req.createdByEmail ? req.createdByEmail.split('@')[0] : '' },
            { label: 'Engineering / Verify', stamp: req.completedByEmail ? req.completedByEmail.split('@')[0] : '' },
            { label: 'Finance / GM', stamp: '' }
        ], y, palette, { withDateLine: true });
        drawVoucherFooter(pdf, cfg, 'JCC');
        saveJsPdfDocument(pdf, `JCC_${jccNo.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("Job Completion Certificate (JCC) PDF downloaded!");
    } catch (err) {
        console.error('JCC PDF error:', err);
        showNotification("Could not generate JCC PDF.", true);
    }
}

export function downloadRequestVoucherPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) {
        showNotification("Request details not found.", true);
        return;
    }
    if (isServiceRequest(req)) {
        return req.status === 'Completed' ? downloadJccPdf(requestId) : downloadWoPdf(requestId);
    }
    const isPO = isPurchaseRequest(req);
    if (isPO) {
        if (['Pending', 'Rejected', 'Cancelled'].includes(req.status)) {
            return downloadPrPdf(requestId);
        }
        return downloadPoPdf(requestId);
    }
    if (['Partially Issued', 'Issued'].includes(req.status)) {
        return downloadSivPdf(requestId);
    }
    return downloadSrvPdf(requestId);
}

/**
 * Voucher 5: Store Goods Receiving Note (GRN) PDF with Item Code, Rejected Qty, VAT Breakdown & 5 Signatures.
 */
export function downloadGrnPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) {
        showNotification("Purchase Order details not found.", true);
        return;
    }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) {
        showNotification("PDF generation libraries not loaded. Please refresh the page.", true);
        return;
    }

    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const pageWidth = pdf.internal.pageSize.getWidth();
        const grnNo = getDisplayVoucherCode(req, 'GRN');
        const poNo = getDisplayVoucherCode(req, 'PO');

        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'STORE GOODS RECEIVING NOTE (GRN)',
            voucherCode: grnNo,
            rightSubline: `PO Ref: ${poNo} | ${req.status || 'Received'}`,
            useGrnColor: true
        });

        const receivedDate = req.lastReceivedAt?.toDate ? req.lastReceivedAt.toDate().toLocaleString() : new Date().toLocaleString();
        const grnNormTerms = normalizePaymentTerm(req.paymentTerms);
        const grnTermsLabel = (Boolean(req.isCreditPurchase) || isCreditPaymentTerm(grnNormTerms)) ? `${grnNormTerms} [CREDIT]` : grnNormTerms;
        const metaRows = [
            ['GRN No.:', grnNo, 'Date:', receivedDate],
            ['PO No.:', poNo, 'Delivery Note No.:', req.deliveryNote || 'N/A'],
            ['Supplier Name:', req.supplier || 'Vendor', 'Receiving Store:', req.receivingStore || cfg.receivingStoreName || 'Central Store'],
            ['Supplier TIN:', req.supplierTin || 'N/A', 'Payment Terms:', grnTermsLabel]
        ];

        pdf.autoTable({
            body: metaRows,
            startY: y,
            theme: 'grid',
            styles: { fontSize: 8.1, cellPadding: 2.2 },
            columnStyles: {
                0: { fontStyle: 'bold', fillColor: palette.grnTint, cellWidth: 30 },
                1: { cellWidth: 61 },
                2: { fontStyle: 'bold', fillColor: palette.grnTint, cellWidth: 30 },
                3: { cellWidth: 61 }
            },
            margin: { left: margin, right: margin }
        });

        const head = [['No.', 'Item Code', 'Description', 'Unit', 'Qty Ord.', 'Qty Recv.', 'Qty Rej.', 'Remarks']];
        const body = (req.items || []).map((it, idx) => {
            const ord = Number(it.quantity || 0);
            const rec = Number(it.receivedQuantity || 0);
            const dmg = Number(it.damagedQuantity || 0);
            const remarkParts = [];
            if (it.notPurchased) remarkParts.push('Not Bought');
            if (it.supplier && req.supplier && req.supplier.includes(',')) remarkParts.push(it.supplier);
            if (it.actualPrice > 0 && Math.abs(it.actualPrice - (it.price || 0)) > 0.01) remarkParts.push(`Act: ${formatMoney(it.actualPrice, cfg.currency)}`);
            return [
                idx + 1,
                resolveRequestRowItemCode(it),
                `${it.name || ''}${it.specification ? `\n(${it.specification})` : ''}`,
                it.unit || 'Each',
                ord,
                rec,
                dmg,
                remarkParts.join(' • ') || (rec >= ord && !it.notPurchased ? 'OK' : '')
            ];
        });

        pdf.autoTable({
            head,
            body,
            startY: pdf.lastAutoTable.finalY + 6,
            theme: 'grid',
            headStyles: { fillColor: palette.grnPrimary, fontSize: 7.8, textColor: [255, 255, 255] },
            styles: { fontSize: 7.8, cellPadding: 2.1 },
            columnStyles: {
                0: { halign: 'center', cellWidth: 8 },
                1: { halign: 'center', cellWidth: 18, font: 'courier' },
                3: { halign: 'center', cellWidth: 15 },
                4: { halign: 'center', cellWidth: 16 },
                5: { halign: 'center', cellWidth: 17, fontStyle: 'bold' },
                6: { halign: 'center', cellWidth: 15 },
                7: { cellWidth: 32 }
            },
            margin: { left: margin, right: margin }
        });

        const fin = computeGrnFinancials(req);
        let cursorY = pdf.lastAutoTable.finalY + 6;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.8);
        pdf.setTextColor(60);
        pdf.text(`Subtotal: ${formatMoney(fin.subtotal, cfg.currency)}`, pageWidth - margin, cursorY, { align: 'right' });
        cursorY += 4.8;
        if (fin.discountAmount > 0) {
            pdf.text(`Discount: -${formatMoney(fin.discountAmount, cfg.currency)}`, pageWidth - margin, cursorY, { align: 'right' });
            cursorY += 4.8;
        }
        if (fin.taxRate > 0) {
            pdf.text(`${fin.taxLabel} (${fin.taxRate}%${fin.taxIncluded ? ' Incl.' : ''}): ${formatMoney(fin.taxAmount, cfg.currency)}${fin.taxIncluded ? ' (incl.)' : ''}`, pageWidth - margin, cursorY, { align: 'right' });
            cursorY += 5;
        }
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(11);
        pdf.setTextColor(...palette.grnPrimary);
        pdf.text(`Grand Total: ${formatMoney(fin.grandTotal, cfg.currency)}`, pageWidth - margin, cursorY + 1, { align: 'right' });
        cursorY += 8;

        if (req.receiveNotes) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8);
            pdf.setTextColor(70);
            pdf.text(`Inspection / Storage Notes: ${req.receiveNotes}`, margin, cursorY, { maxWidth: pageWidth - margin * 2 });
            cursorY += 6;
        }

        drawVoucherSignatures(pdf, [
            { label: 'Delivered By', stamp: '' },
            { label: 'Received By', stamp: req.lastReceivedByEmail ? req.lastReceivedByEmail.split('@')[0] : '' },
            { label: 'Quality Checked', stamp: '' },
            { label: 'Storekeeper', stamp: req.lastReceivedByEmail ? req.lastReceivedByEmail.split('@')[0] : '' },
            { label: 'Finance', stamp: '' }
        ], cursorY, palette);
        drawVoucherFooter(pdf, cfg, 'GRN');

        saveJsPdfDocument(pdf, `GRN_${grnNo.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("Goods Received Note (GRN) PDF downloaded!");
    } catch (err) {
        console.error('GRN PDF error:', err);
        showNotification("Could not generate GRN PDF.", true);
    }
}

/**
 * Records a partial or full supplier payment against a Purchase Order (AP tracking).
 */
export async function handleRecordPaymentSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_payments')) {
        showNotification("You don't have permission to record supplier payments.", true);
        return;
    }
    const reqId = document.getElementById('pay-req-id')?.value;
    const amount = roundQty(parseFloat(document.getElementById('pay-amount')?.value) || 0, 2);
    const payDate = document.getElementById('pay-date')?.value || getLocalDateIsoString();
    const dueDate = document.getElementById('pay-due-date')?.value || '';
    const method = document.getElementById('pay-method')?.value || 'Bank Transfer';
    const reference = (document.getElementById('pay-reference')?.value || '').trim();
    if (!reqId || amount <= 0 || !reference) {
        showNotification("Please enter a valid payment amount and receipt/bank reference.", true);
        return;
    }
    showLoadingOverlay();
    try {
        const reqRef = doc(state.db, 'requests', reqId);
        const userEmail = state.auth?.currentUser?.email || normalizeRole(state.userRole);
        const patch = await runTransaction(state.db, async (tx) => {
            const snap = await tx.get(reqRef);
            if (!snap.exists()) throw new ValidationError("Purchase order not found.");
            const live = { id: snap.id, ...snap.data() };
            const summary = computePaymentSummary(live);
            if (amount > summary.balanceDue + 0.01) {
                throw new ValidationError(`Payment exceeds remaining balance due (${formatMoney(summary.balanceDue, getHotelSettings().currency)}).`);
            }
            const nextPaid = roundQty(summary.paidAmount + amount, 2);
            const nextStatus = nextPaid >= summary.netPayable - 0.009 ? 'Paid' : 'Partially Paid';
            const nextHistory = [
                ...(Array.isArray(live.paymentHistory) ? live.paymentHistory : []),
                { amount, date: payDate, method, reference, recordedByEmail: userEmail, recordedAt: new Date().toISOString() }
            ];
            const payload = {
                paidAmount: nextPaid,
                paymentStatus: nextStatus,
                paymentDueDate: dueDate || summary.dueDate || computePaymentDueDateIso(live.lastReceivedAt || live.orderedAt || live.createdAt, live.paymentTerms),
                lastPaymentRef: reference,
                lastPaymentDate: payDate,
                paymentHistory: nextHistory
            };
            tx.update(reqRef, payload);
            return payload;
        });
        hideRecordPaymentModal();
        patchRequestInCaches(reqId, patch);
        if (patch.paymentStatus === 'Paid') {
            if (Array.isArray(state.unpaidCreditsCache)) {
                state.unpaidCreditsCache = state.unpaidCreditsCache.filter(r => r.id !== reqId);
            }
            if (Array.isArray(state.legacyCreditsCache)) {
                state.legacyCreditsCache = state.legacyCreditsCache.filter(r => r.id !== reqId);
            }
            state.allRequestsCache = rebuildMergedRequestsCache(state);
        }
        renderUnpaidCreditsBanner(state.allRequestsCache);
        renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
        renderVendorsTable(state.vendorsCache, document.getElementById('vendors-search')?.value || '');
        applyReportFilters();
        const updatedReq = (state.allRequestsCache || []).find(r => r.id === reqId);
        if (updatedReq) showRequestDetailsModal(updatedReq);
        writeAuditLog({ action: 'PAYMENT_RECORDED', entityType: 'request', entityId: reqId, summary: `Recorded ${formatMoney(amount, getHotelSettings().currency)} (${method}${reference ? `, ref ${reference}` : ''}) -> ${patch.paymentStatus}` });
        showNotification(`Payment of ${formatMoney(amount, getHotelSettings().currency)} recorded (${patch.paymentStatus}).`);
    } catch (err) {
        if (err instanceof ValidationError) showNotification(err.message, true);
        else {
            console.error("Error recording payment:", err);
            showNotification("Failed to record supplier payment.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Records a Return to Vendor (RTV) / Supplier Credit Note atomically (decrements store stock,
 * appends immutable OUT ledger record, updates creditNoteTotal and AP payment status).
 */
export async function handleReturnToVendorSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_rtv')) {
        showNotification("You don't have permission to record vendor returns (RTV).", true);
        return;
    }
    const reqId = document.getElementById('rtv-req-id')?.value;
    const creditNoteNo = (document.getElementById('rtv-credit-note')?.value || '').trim();
    const reason = (document.getElementById('rtv-reason')?.value || '').trim();
    const qtyInputs = Array.from(document.querySelectorAll('#rtv-form .rtv-qty-input'));
    const returnMap = new Map();
    qtyInputs.forEach(inp => {
        const q = Math.max(0, roundQty(parseFloat(inp.value) || 0));
        if (q > 0) returnMap.set(parseInt(inp.dataset.index, 10), q);
    });
    if (!reqId || !creditNoteNo || !reason || returnMap.size === 0) {
        showNotification("Enter Credit Note #, reason, and at least one return quantity.", true);
        return;
    }
    showLoadingOverlay();
    try {
        const reqRef = doc(state.db, 'requests', reqId);
        const preSnap = await getDoc(reqRef);
        if (!preSnap.exists()) throw new ValidationError("Purchase order not found.");
        const preItems = preSnap.data().items || [];
        const invRefs = new Map();
        for (const [idx] of returnMap.entries()) {
            const it = preItems[idx];
            if (!it) continue;
            const ref = await resolveInventoryDocRef(it);
            if (!ref) throw new ValidationError(`Inventory item "${it.name}" not found in Store.`);
            invRefs.set(idx, ref);
        }
        const userEmail = state.auth?.currentUser?.email || normalizeRole(state.userRole);
        const result = await runTransaction(state.db, async (tx) => {
            const rSnap = await tx.get(reqRef);
            if (!rSnap.exists()) throw new ValidationError("Purchase order not found.");
            const live = { id: rSnap.id, ...rSnap.data() };
            const items = Array.isArray(live.items) ? live.items.map(it => ({ ...it })) : [];

            const uniqueInv = new Map();
            for (const ref of invRefs.values()) {
                if (!uniqueInv.has(ref.id)) {
                    const iSnap = await tx.get(ref);
                    if (!iSnap.exists()) throw new ValidationError("Store inventory record missing.");
                    uniqueInv.set(ref.id, { ref, data: iSnap.data(), stock: Number(iSnap.data().stock || 0) });
                }
            }

            let creditAmount = 0;
            const summaryParts = [];
            const movements = [];
            for (const [idx, retQty] of returnMap.entries()) {
                const it = items[idx];
                const invState = uniqueInv.get(invRefs.get(idx).id);
                const maxReturnable = roundQty(Math.max(0, Number(it.receivedQuantity || 0) - Number(it.returnedQuantity || 0)));
                if (retQty > maxReturnable + 0.0001) {
                    throw new ValidationError(`Cannot return ${retQty} of "${it.name}" (max returnable: ${maxReturnable}).`);
                }
                const factor = Number(it.conversionFactor) || getUnitConversionFactor(it.unit || invState.data.unit, invState.data.unit, invState.data.packageSize);
                const baseRetQty = roundQty(retQty * factor);
                if (baseRetQty > invState.stock + 0.0001) {
                    throw new ValidationError(`Only ${invState.stock} ${invState.data.unit || ''} in Store for "${it.name}".`);
                }
                const prevStock = invState.stock;
                invState.stock = roundQty(prevStock - baseRetQty);
                const unitPrice = Number((it.actualPrice > 0 ? it.actualPrice : it.price) || 0);
                creditAmount = roundQty(creditAmount + (retQty * unitPrice), 2);
                it.returnedQuantity = roundQty(Number(it.returnedQuantity || 0) + retQty);
                summaryParts.push(`${retQty}x ${it.name}`);
                movements.push(buildMovementEntry({
                    itemId: invState.ref.id,
                    itemName: it.name,
                    category: invState.data.category || 'General',
                    type: 'OUT',
                    quantity: baseRetQty,
                    previousStock: prevStock,
                    newStock: invState.stock,
                    unitPrice,
                    department: 'Vendor Return (RTV)',
                    recipient: it.supplier || live.supplier || 'Supplier',
                    reason: `RTV ${creditNoteNo}: ${reason} (PO #${reqId.substring(0, 8)})`
                }));
            }

            const nextCreditTotal = roundQty(Number(live.creditNoteTotal || 0) + creditAmount, 2);
            const nextRtvHistory = [
                ...(Array.isArray(live.rtvHistory) ? live.rtvHistory : []),
                { creditNoteNo, date: getLocalDateIsoString(), summary: summaryParts.join(', '), reason, creditAmount, recordedByEmail: userEmail, recordedAt: new Date().toISOString() }
            ];
            const payAfter = computePaymentSummary({ ...live, creditNoteTotal: nextCreditTotal });
            uniqueInv.forEach(s => tx.update(s.ref, { stock: s.stock }));
            movements.forEach(m => tx.set(doc(collection(state.db, 'stock_movements')), m));
            const patch = { items, creditNoteTotal: nextCreditTotal, rtvHistory: nextRtvHistory, paymentStatus: payAfter.paymentStatus };
            tx.update(reqRef, patch);
            return { patch, creditAmount };
        });

        hideReturnVendorModal();
        patchRequestInCaches(reqId, result.patch);
        renderUnpaidCreditsBanner(state.allRequestsCache);
        const updatedReq = (state.allRequestsCache || []).find(r => r.id === reqId);
        if (updatedReq) showRequestDetailsModal(updatedReq);
        writeAuditLog({ action: 'RTV_RECORDED', entityType: 'request', entityId: reqId, summary: `RTV ${creditNoteNo} (-${formatMoney(result.creditAmount, getHotelSettings().currency)}): ${reason}` });
        showNotification(`RTV Credit Note ${creditNoteNo} recorded (-${formatMoney(result.creditAmount, getHotelSettings().currency)}). Store stock updated.`);
    } catch (err) {
        if (err instanceof ValidationError) showNotification(err.message, true);
        else {
            console.error("Error recording RTV:", err);
            showNotification("Failed to record vendor return.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Exports a branded PDF summary of recorded Returns to Vendor / Credit Notes for a PO.
 */
export function downloadRtvPdf(reqId) {
    const req = (state.allRequestsCache || []).find(r => r.id === reqId);
    if (!req || !Array.isArray(req.rtvHistory) || req.rtvHistory.length === 0) {
        showNotification("No RTV / Credit Note history found for this order.", true);
        return;
    }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) {
        showNotification("PDF generation libraries not loaded.", true);
        return;
    }
    const cfg = getHotelSettings();
    const pdf = new jsPDF('p', 'mm', 'a4');
    const margin = 14;
    const pageWidth = pdf.internal.pageSize.getWidth();
    pdf.setFillColor(159, 18, 57);
    pdf.rect(0, 0, pageWidth, 24, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFontSize(14);
    pdf.text(`${cfg.hotelName} — Return to Vendor / Credit Note`, margin, 12);
    pdf.setFontSize(8.5);
    pdf.text(`PO #${req.id.substring(0, 8)}   |   Supplier: ${req.supplier || 'Multiple'}   |   Total Credit: ${formatMoney(req.creditNoteTotal || 0, cfg.currency)}`, margin, 19);
    pdf.autoTable({
        head: [['Credit Note #', 'Date', 'Returned Items', 'Reason', 'Credit Amount', 'Recorded By']],
        body: req.rtvHistory.map(r => [r.creditNoteNo || '', r.date || '', r.summary || '', r.reason || '', formatMoney(r.creditAmount || 0, cfg.currency), r.recordedByEmail || '']),
        startY: 32,
        styles: { fontSize: 8 },
        headStyles: { fillColor: [159, 18, 57] },
        margin: { left: margin, right: margin }
    });
    saveJsPdfDocument(pdf, `RTV_CreditNote_${req.id.substring(0, 8)}.pdf`);
    showNotification("RTV / Credit Note PDF downloaded!");
}

/**
 * Appends a strictly validated HTTPS invoice, receipt, or vendor quote link to a PO.
 */
export async function handleAddAttachmentSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'upload_attachments')) {
        showNotification("You don't have permission to upload PO attachments.", true);
        return;
    }
    const reqId = document.getElementById('attach-req-id')?.value;
    const mode = document.getElementById('attach-mode')?.value || 'link';
    const label = (document.getElementById('attach-label')?.value || '').trim();
    const type = document.getElementById('attach-type')?.value || 'Supplier Invoice';
    if (!reqId || !label) {
        showNotification("Please provide a document label.", true);
        return;
    }

    showLoadingOverlay();
    try {
        let entry = null;
        if (mode === 'upload') {
            const cfg = state.attachmentsConfig || {};
            if (!cfg.cloudName || !cfg.uploadPreset) {
                showNotification("Cloudinary attachments are not configured in Settings yet. Use Paste HTTPS Link or ask an Admin.", true);
                return;
            }
            const fileInput = document.getElementById('attach-file-input');
            const file = fileInput?.files?.[0] || null;
            const fileCheck = validateAttachmentFile(file);
            if (!fileCheck.valid) {
                showNotification(fileCheck.error, true);
                return;
            }
            const uploaded = await uploadAttachmentToCloudinary({
                file,
                cloudName: cfg.cloudName,
                uploadPreset: cfg.uploadPreset,
                folder: cfg.folder || 'hotel-po-attachments'
            });
            entry = {
                label,
                type,
                url: uploaded.secureUrl,
                publicId: uploaded.publicId,
                bytes: uploaded.bytes,
                format: uploaded.format || fileCheck.ext,
                source: 'cloudinary',
                uploadedByEmail: state.auth?.currentUser?.email || normalizeRole(state.userRole),
                uploadedAt: new Date().toISOString()
            };
        } else {
            const rawUrl = document.getElementById('attach-url')?.value || '';
            const check = validateSafeAttachmentUrl(rawUrl);
            if (!check.valid) {
                showNotification(check.error || "Please provide a valid https:// URL.", true);
                return;
            }
            entry = {
                label,
                type,
                url: check.url,
                source: 'link',
                uploadedByEmail: state.auth?.currentUser?.email || normalizeRole(state.userRole),
                uploadedAt: new Date().toISOString()
            };
        }

        await updateDoc(doc(state.db, 'requests', reqId), { attachments: arrayUnion(entry) });
        const cur = (state.allRequestsCache || []).find(r => r.id === reqId);
        const nextAttachments = [...(Array.isArray(cur?.attachments) ? cur.attachments : []), entry];
        patchRequestInCaches(reqId, { attachments: nextAttachments });
        hideAttachmentsModal();
        const updatedReq = (state.allRequestsCache || []).find(r => r.id === reqId);
        if (updatedReq) showRequestDetailsModal(updatedReq);
        showNotification(entry.source === 'cloudinary' ? "File uploaded to Cloudinary & attached to PO!" : "Attachment link added to purchase order.");
    } catch (err) {
        console.error("Error adding attachment:", err);
        showNotification(err.message || "Failed to attach document.", true);
    } finally {
        hideLoadingOverlay();
    }
}

// ============================================================================
// CSV Report Download
// ============================================================================

/**
 * Generates and downloads a formula-safe CSV report from currently filtered requests.
 */
export async function downloadReportCsv() {
    if (!hasPermission(state.userRole, 'export_reports')) {
        showNotification("You don't have permission to export reports.", true);
        return;
    }
    if (!state.reportsRangeLoaded) {
        showNotification("Please select a From Date and To Date and click Load Report first.", true);
        return;
    }
    try {
        const activeList = getFilteredReportRequests();
        if (!Array.isArray(activeList) || activeList.length === 0) {
            showNotification("No requests found with current filters. Nothing to export.", true);
            return;
        }

        const cfg = getHotelSettings();
        const curr = cfg.currency || 'Birr';
        const fromStr = state.reportsRangeFrom || '';
        const toStr = state.reportsRangeTo || '';
        const dateTag = (fromStr && toStr) ? `${fromStr}_to_${toStr}` : new Date().toISOString().split('T')[0];
        const safeHotel = (cfg.hotelName || 'Hotel_PO').replace(/[^a-z0-9]/gi, '_');
        const ds = buildExcelReportDataset(activeList, {
            users: state.allUsersCache,
            showEcDates: cfg.showEthiopianDates !== false
        });

        const ExcelJS = typeof window !== 'undefined' ? window.ExcelJS : null;
        if (!ExcelJS || !ExcelJS.Workbook) {
            // Offline fallback: clean numeric CSV (no embedded currency strings so Excel can SUM)
            const headers = [
                'Ref #', 'Date', 'Flow', 'Department', 'Status', 'Vendor', 'Item Name', 'Unit',
                'Orig Qty', 'Final Qty', 'Received Qty', 'Issued Qty', `Unit Price (${curr})`, `Line Total (${curr})`, 'Item State'
            ];
            const csvRows = ds.lineItemRows.map(r => [
                r.ref, r.date, r.flow, r.department, r.status, r.vendor, r.itemName, r.unit,
                r.origQty, r.finalQty, r.receivedQty, r.issuedQty, r.unitPrice, r.lineTotal, r.itemState
            ].map(safeCsvCell).join(','));
            const csvContent = [headers.join(','), ...csvRows].join('\n');
            const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
            saveBlobFile(blob, `${safeHotel}_Line_Items_${dateTag}.csv`, 'text/csv;charset=utf-8;');
            showNotification("Excel library unavailable offline — downloaded clean numeric CSV fallback.");
            return;
        }

        showNotification("Building organized Excel (.xlsx) workbook...", false);
        const wb = new ExcelJS.Workbook();
        wb.creator = cfg.hotelName || 'Hotel PO System';
        wb.created = new Date();
        wb.modified = new Date();

        const NAVY = 'FF1A365D';
        const GOLD = 'FFBFA76F';
        const SUB_BG = 'FFF1F5F9';
        const ZEBRA = 'FFF8FAFC';
        const BORDER_COLOR = 'FFD1D5DB';
        const MONEY_FMT = '#,##0.00';
        const QTY_FMT = '#,##0.##';
        const PCT_FMT = '0.0"%"';
        const thinBorder = {
            top: { style: 'thin', color: { argb: BORDER_COLOR } },
            left: { style: 'thin', color: { argb: BORDER_COLOR } },
            bottom: { style: 'thin', color: { argb: BORDER_COLOR } },
            right: { style: 'thin', color: { argb: BORDER_COLOR } }
        };

        const colLetter = (n) => {
            let s = '';
            let num = n;
            while (num > 0) {
                const mod = (num - 1) % 26;
                s = String.fromCharCode(65 + mod) + s;
                num = Math.floor((num - mod) / 26);
            }
            return s;
        };

        const applyBanner = (ws, colCount, title, subtitle, tabColor = NAVY) => {
            ws.properties.tabColor = { argb: tabColor };
            ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.2, footer: 0.2 } };
            const lastCol = colLetter(Math.max(1, colCount));
            ws.mergeCells(`A1:${lastCol}1`);
            const c1 = ws.getCell('A1');
            c1.value = `${cfg.hotelName || 'Hotel PO System'} — ${title}`;
            c1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
            c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: tabColor } };
            c1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
            ws.getRow(1).height = 28;

            ws.mergeCells(`A2:${lastCol}2`);
            const c2 = ws.getCell('A2');
            c2.value = `${subtitle}  |  Period: ${fromStr && toStr ? `${fromStr} to ${toStr}` : 'Filtered View'}  |  Currency: ${curr}  |  Generated: ${new Date().toLocaleString()}`;
            c2.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF1E293B' } };
            c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SUB_BG } };
            c2.border = { bottom: { style: 'medium', color: { argb: GOLD } } };
            c2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
            ws.getRow(2).height = 19;
        };

        const styleStatusCell = (cell, val) => {
            const v = String(val || '').toUpperCase();
            if (['PAID', 'ISSUED', 'RECEIVED', 'COMPLETED', 'OK'].includes(v)) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
                cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF166534' } };
            } else if (['OVERDUE', 'REJECTED', 'CANCELLED', 'NOT BOUGHT'].includes(v)) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
                cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF991B1B' } };
            } else if (['UNPAID', 'PARTIALLY PAID', 'PENDING', 'AMENDMENT PENDING', 'QTY CONSENT PENDING', 'MD APPROVAL PENDING', 'OVER-PURCHASED', 'UNIT CHANGED'].includes(v)) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
                cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF92400E' } };
            } else if (['ORDERED', 'APPROVED', 'PARTIALLY RECEIVED', 'PARTIALLY ISSUED'].includes(v)) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
                cell.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF1E40AF' } };
            }
        };

        const buildDataSheet = ({ name, title, subtitle, tabColor, columns, rows, totalKeys = [], statusKeys = [], emptyMsg = 'No records in this category for the selected filters.' }) => {
            const ws = wb.addWorksheet(name);
            applyBanner(ws, columns.length, title, subtitle, tabColor);
            const hdrRowIdx = 4;
            const hdrRow = ws.getRow(hdrRowIdx);
            hdrRow.height = 24;
            columns.forEach((col, i) => {
                const cell = hdrRow.getCell(i + 1);
                cell.value = col.header;
                cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: tabColor } };
                cell.alignment = { vertical: 'middle', horizontal: col.align || 'left', wrapText: true };
                cell.border = thinBorder;
            });

            if (rows.length === 0) {
                ws.mergeCells(`A5:${colLetter(columns.length)}5`);
                const ec = ws.getCell('A5');
                ec.value = emptyMsg;
                ec.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF64748B' } };
                ec.alignment = { horizontal: 'center', vertical: 'middle' };
                ws.getRow(5).height = 26;
            } else {
                const startRow = 5;
                rows.forEach((rowObj, rIdx) => {
                    const exRow = ws.getRow(startRow + rIdx);
                    const isEven = rIdx % 2 === 1;
                    columns.forEach((col, cIdx) => {
                        const cell = exRow.getCell(cIdx + 1);
                        const raw = rowObj[col.key];
                        const isNum = col.type === 'money' || col.type === 'qty' || col.type === 'int' || col.type === 'pct';
                        const isBlankNum = isNum && col.allowBlank && (raw === null || raw === undefined || raw === '');
                        cell.value = isBlankNum ? '—' : (isNum ? (Number.isFinite(Number(raw)) ? Number(raw) : 0) : safeExcelText(raw));
                        cell.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF1E293B' }, bold: Boolean(col.bold) };
                        cell.border = thinBorder;
                        if (isEven) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } };
                        if (!isBlankNum) {
                            if (col.type === 'money') cell.numFmt = MONEY_FMT;
                            else if (col.type === 'qty') cell.numFmt = QTY_FMT;
                            else if (col.type === 'int') cell.numFmt = '#,##0';
                            else if (col.type === 'pct') cell.numFmt = PCT_FMT;
                        }
                        cell.alignment = { vertical: 'middle', horizontal: col.align || (isBlankNum ? 'center' : (isNum ? 'right' : 'left')), wrapText: Boolean(col.wrap) };
                        if (statusKeys.includes(col.key)) styleStatusCell(cell, raw);
                    });
                });

                const endRow = startRow + rows.length - 1;
                if (totalKeys.length > 0) {
                    const totRow = ws.getRow(endRow + 1);
                    totRow.height = 22;
                    columns.forEach((col, cIdx) => {
                        const cell = totRow.getCell(cIdx + 1);
                        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
                        cell.border = {
                            top: { style: 'thin', color: { argb: NAVY } },
                            bottom: { style: 'double', color: { argb: NAVY } },
                            left: thinBorder.left,
                            right: thinBorder.right
                        };
                        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
                        if (cIdx === 0) {
                            cell.value = `TOTAL (${rows.length})`;
                            cell.alignment = { vertical: 'middle', horizontal: 'left' };
                        } else if (totalKeys.includes(col.key)) {
                            const letter = colLetter(cIdx + 1);
                            const sumVal = roundQty(rows.reduce((s, r) => s + (Number(r[col.key]) || 0), 0), 2);
                            cell.value = { formula: `SUM(${letter}${startRow}:${letter}${endRow})`, result: sumVal };
                            cell.numFmt = col.type === 'int' ? '#,##0' : (col.type === 'qty' ? QTY_FMT : MONEY_FMT);
                            cell.alignment = { vertical: 'middle', horizontal: 'right' };
                        }
                    });
                }

                ws.autoFilter = {
                    from: { row: hdrRowIdx, column: 1 },
                    to: { row: endRow, column: columns.length }
                };
            }

            ws.views = [{ state: 'frozen', ySplit: hdrRowIdx, xSplit: 1 }];
            columns.forEach((col, i) => {
                let maxLen = String(col.header || '').length;
                if (!col.wrap) {
                    rows.slice(0, 120).forEach(r => {
                        const len = String(r[col.key] ?? '').length;
                        if (len > maxLen) maxLen = len;
                    });
                }
                const targetW = col.width || Math.min(40, Math.max(11, maxLen + 3));
                ws.getColumn(i + 1).width = targetW;
            });
            return ws;
        };

        // ---- Tab 1: Executive Summary ----
        const sumWs = wb.addWorksheet('Executive Summary');
        applyBanner(sumWs, 9, 'Executive Monthly Procurement & Store Report', `All Flows Classified (${ds.analytics.totalCount} total records)`, NAVY);

        // Left block: Executive KPI Summary (cols A-C)
        const addSubHeader = (ws, range, text, bg = 'FF2C5282') => {
            ws.mergeCells(range);
            const cell = ws.getCell(range.split(':')[0]);
            cell.value = text;
            cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
            cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
        };
        sumWs.getRow(4).height = 22;
        addSubHeader(sumWs, 'A4:C4', 'EXECUTIVE KPI SUMMARY', NAVY);
        addSubHeader(sumWs, 'E4:I4', 'MONTHLY PERIOD BREAKDOWN', 'FF2C5282');

        const kpiRows = [
            ['Total Requests / Orders', ds.analytics.totalCount, 'int'],
            ['Purchase Orders (Flow B — PO)', ds.analytics.purchaseCount, 'int'],
            ['Store Requisitions (Flow A — SRV/SIV)', ds.analytics.storeCount, 'int'],
            ['Service Orders (Flow C — WO/JCC)', ds.analytics.serviceCount, 'int'],
            ['Completed / Fulfilled', ds.analytics.completedCount, 'int'],
            ['Pending / In Approval', ds.analytics.pendingCount, 'int'],
            ['Rejected / Cancelled', ds.analytics.rejectedOrCancelledCount, 'int'],
            ['Completion Rate (%)', ds.analytics.completionRatePct, 'pct'],
            [`Estimated External Spend (${curr})`, ds.analytics.poEstimatedOnCommitted, 'money'],
            [`Committed PO Spend (${curr})`, ds.analytics.poCommittedSpend, 'money'],
            [`Committed Store Issues (${curr})`, ds.analytics.storeCommittedSpend, 'money'],
            [`Committed Service Orders (${curr})`, ds.analytics.serviceCommittedSpend, 'money'],
            [`Total Committed Spend (${curr})`, ds.analytics.totalCommittedSpend, 'money'],
            [`Variance vs Estimate (${curr})`, ds.analytics.varianceAmount, 'money'],
            [`AP Net Payable (${curr})`, ds.ap.totalNetPayable, 'money'],
            [`AP Total Paid (${curr})`, ds.ap.totalPaid, 'money'],
            [`AP Balance Due (${curr})`, ds.ap.totalBalanceDue, 'money'],
            [`Open Unpaid Credits (${ds.ap.unpaidCreditCount})`, ds.ap.unpaidCreditBalance, 'money'],
            [`Overdue AP Balance (${ds.ap.overdueCount})`, ds.ap.overdueAmount, 'money']
        ];
        kpiRows.forEach(([label, val, type], i) => {
            const r = 5 + i;
            sumWs.mergeCells(`A${r}:B${r}`);
            const lc = sumWs.getCell(`A${r}`);
            lc.value = label;
            lc.font = { name: 'Calibri', size: 9.5, bold: label.includes('Total Committed') || label.includes('AP Balance Due') || label.includes('Overdue') };
            lc.border = thinBorder;
            if (i % 2 === 1) lc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } };
            lc.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

            const vc = sumWs.getCell(`C${r}`);
            vc.value = Number(val) || 0;
            vc.numFmt = type === 'int' ? '#,##0' : (type === 'pct' ? PCT_FMT : MONEY_FMT);
            vc.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: label.includes('Overdue') && Number(val) > 0 ? 'FF991B1B' : (label.includes('AP Total Paid') ? 'FF166534' : 'FF0F172A') } };
            vc.border = thinBorder;
            if (i % 2 === 1) vc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA } };
            vc.alignment = { vertical: 'middle', horizontal: 'right' };
            sumWs.getRow(r).height = 19;
        });

        // Right block: Monthly Period Breakdown (cols E-I)
        const pHdrs = ['Period', 'Reqs', `PO + WO (${curr})`, `Store (${curr})`, `Variance (${curr})`];
        pHdrs.forEach((h, idx) => {
            const c = sumWs.getCell(5, 5 + idx);
            c.value = h;
            c.font = { name: 'Calibri', size: 9, bold: true, color: { argb: 'FF1E293B' } };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
            c.border = thinBorder;
            c.alignment = { horizontal: idx === 0 ? 'left' : 'right', vertical: 'middle' };
        });
        ds.analytics.periods.forEach((p, idx) => {
            const r = 6 + idx;
            const extAmt = roundQty(Number(p.poCommitted || 0) + Number(p.serviceCommitted || 0), 2);
            const vals = [p.label, p.count, extAmt, roundQty(p.storeCommitted || 0, 2), roundQty(p.variance || 0, 2)];
            vals.forEach((v, cIdx) => {
                const c = sumWs.getCell(r, 5 + cIdx);
                c.value = v;
                c.font = { name: 'Calibri', size: 9.5 };
                c.border = thinBorder;
                if (cIdx > 0) c.numFmt = cIdx === 1 ? '#,##0' : MONEY_FMT;
                c.alignment = { horizontal: cIdx === 0 ? 'left' : 'right', vertical: 'middle' };
            });
        });

        // Status & Priority tables below Monthly Breakdown
        const stStart = Math.max(8 + ds.analytics.periods.length, 13);
        addSubHeader(sumWs, `E${stStart}:G${stStart}`, 'BY REQUEST STATUS', 'FF334155');
        addSubHeader(sumWs, `H${stStart}:I${stStart}`, 'BY PRIORITY', 'FF475569');
        ['Status', 'Count', `Total (${curr})`].forEach((h, i) => {
            const c = sumWs.getCell(stStart + 1, 5 + i);
            c.value = h;
            c.font = { name: 'Calibri', size: 9, bold: true };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
            c.border = thinBorder;
        });
        ds.statusBreakdown.forEach((s, idx) => {
            const r = stStart + 2 + idx;
            const c1 = sumWs.getCell(r, 5); c1.value = s.status; c1.border = thinBorder; styleStatusCell(c1, s.status);
            const c2 = sumWs.getCell(r, 6); c2.value = s.count; c2.numFmt = '#,##0'; c2.border = thinBorder; c2.alignment = { horizontal: 'right' };
            const c3 = sumWs.getCell(r, 7); c3.value = s.totalValue; c3.numFmt = MONEY_FMT; c3.border = thinBorder; c3.alignment = { horizontal: 'right' };
        });
        ['Priority', 'Count'].forEach((h, i) => {
            const c = sumWs.getCell(stStart + 1, 8 + i);
            c.value = h;
            c.font = { name: 'Calibri', size: 9, bold: true };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
            c.border = thinBorder;
        });
        ds.priorityBreakdown.forEach((p, idx) => {
            const r = stStart + 2 + idx;
            const c1 = sumWs.getCell(r, 8); c1.value = p.priority; c1.border = thinBorder;
            const c2 = sumWs.getCell(r, 9); c2.value = p.count; c2.numFmt = '#,##0'; c2.border = thinBorder; c2.alignment = { horizontal: 'right' };
        });

        [22, 16, 18, 4, 22, 10, 17, 16, 16].forEach((w, i) => { sumWs.getColumn(i + 1).width = w; });
        sumWs.views = [{ state: 'frozen', ySplit: 2 }];

        // ---- Tab 2: By Department ----
        buildDataSheet({
            name: 'By Department',
            title: 'Spend & Volume by Department',
            subtitle: 'Internal Store Issues, External POs & Service Orders combined',
            tabColor: 'FF2C5282',
            columns: [
                { header: 'Department', key: 'department', width: 24, bold: true },
                { header: 'Total Reqs', key: 'count', type: 'int', width: 12 },
                { header: 'PO Count', key: 'poCount', type: 'int', width: 11 },
                { header: 'Store Count', key: 'storeCount', type: 'int', width: 12 },
                { header: 'Service Count', key: 'serviceCount', type: 'int', width: 13 },
                { header: `PO Spend (${curr})`, key: 'poSpend', type: 'money', width: 18 },
                { header: `Store Value (${curr})`, key: 'storeSpend', type: 'money', width: 18 },
                { header: `Service Spend (${curr})`, key: 'serviceSpend', type: 'money', width: 18 },
                { header: `Total Committed (${curr})`, key: 'committedTotal', type: 'money', width: 20, bold: true },
                { header: 'Share %', key: 'sharePct', type: 'pct', width: 11 }
            ],
            rows: ds.deptRows,
            totalKeys: ['count', 'poCount', 'storeCount', 'serviceCount', 'poSpend', 'storeSpend', 'serviceSpend', 'committedTotal']
        });

        // ---- Tab 3: By Vendor ----
        buildDataSheet({
            name: 'By Vendor',
            title: 'Vendor Spend, AP Balances & Scorecard',
            subtitle: 'Pro-rated spend allocation across POs & Service Orders plus delivery/price performance',
            tabColor: 'FF6B46C1',
            columns: [
                { header: 'Vendor / Supplier', key: 'vendor', width: 28, bold: true },
                { header: 'PO / WO #', key: 'poCount', type: 'int', width: 11 },
                { header: 'Line Items', key: 'itemCount', type: 'int', width: 11 },
                { header: `Committed Spend (${curr})`, key: 'committedSpend', type: 'money', width: 20, bold: true },
                { header: 'Share %', key: 'sharePct', type: 'pct', width: 10 },
                { header: `Paid (${curr})`, key: 'paid', type: 'money', width: 16 },
                { header: `Balance Due (${curr})`, key: 'balanceDue', type: 'money', width: 17 },
                { header: `Overdue (${curr})`, key: 'overdue', type: 'money', width: 16 },
                { header: 'Score (0-100)', key: 'score', type: 'int', width: 13, allowBlank: true },
                { header: 'On-Time %', key: 'onTimePct', type: 'pct', width: 12, allowBlank: true },
                { header: 'Reject/Ret %', key: 'rejectionPct', type: 'pct', width: 12 },
                { header: 'Avg Lead Days', key: 'avgLeadDays', type: 'qty', width: 14, allowBlank: true }
            ],
            rows: ds.vendorRows,
            totalKeys: ['poCount', 'itemCount', 'committedSpend', 'paid', 'balanceDue', 'overdue']
        });

        // ---- Tab 4: Purchase Orders (PO) ----
        buildDataSheet({
            name: 'Purchase Orders (PO)',
            title: 'Purchase Orders Register (Flow B — External Vendors)',
            subtitle: 'Full PO financials, taxes, WHT, RTV credit notes & payment status',
            tabColor: 'FF047857',
            columns: [
                { header: 'Ref #', key: 'ref', width: 16, bold: true },
                { header: 'Date', key: 'date', width: 12 },
                { header: 'EC Date', key: 'ecDate', width: 17 },
                { header: 'Department', key: 'department', width: 18 },
                { header: 'Status', key: 'status', width: 18, align: 'center' },
                { header: 'Vendor(s)', key: 'vendors', width: 24 },
                { header: 'Payment Terms', key: 'paymentTerms', width: 22 },
                { header: 'Credit?', key: 'isCredit', width: 9, align: 'center' },
                { header: 'Requested By', key: 'requestedBy', width: 22 },
                { header: 'Approved By', key: 'approvedBy', width: 24 },
                { header: 'Ordered By', key: 'orderedBy', width: 20 },
                { header: 'Invoice / Ref', key: 'invoiceRef', width: 15 },
                { header: `Est. Total (${curr})`, key: 'estimated', type: 'money', width: 16 },
                { header: `Subtotal (${curr})`, key: 'subtotal', type: 'money', width: 15 },
                { header: `VAT / Tax (${curr})`, key: 'tax', type: 'money', width: 15 },
                { header: `Discount (${curr})`, key: 'discount', type: 'money', width: 14 },
                { header: `Actual Total (${curr})`, key: 'actualTotal', type: 'money', width: 17, bold: true },
                { header: `Variance (${curr})`, key: 'variance', type: 'money', width: 15 },
                { header: 'WHT %', key: 'whtRate', type: 'pct', width: 9 },
                { header: `WHT Amt (${curr})`, key: 'whtAmount', type: 'money', width: 14 },
                { header: `RTV Credit (${curr})`, key: 'rtvCredit', type: 'money', width: 14 },
                { header: `Net Payable (${curr})`, key: 'netPayable', type: 'money', width: 16 },
                { header: `Paid (${curr})`, key: 'paid', type: 'money', width: 15 },
                { header: `Balance Due (${curr})`, key: 'balanceDue', type: 'money', width: 16 },
                { header: 'Payment Status', key: 'paymentStatus', width: 16, align: 'center' },
                { header: 'Due Date', key: 'dueDate', width: 12 },
                { header: 'Priority', key: 'priority', width: 10, align: 'center' },
                { header: 'Archived', key: 'archived', width: 9, align: 'center' },
                { header: 'Notes / Approval / Shortage', key: 'notes', width: 34, wrap: true }
            ],
            rows: ds.poRows,
            totalKeys: ['estimated', 'subtotal', 'tax', 'discount', 'actualTotal', 'variance', 'whtAmount', 'rtvCredit', 'netPayable', 'paid', 'balanceDue'],
            statusKeys: ['status', 'paymentStatus']
        });

        // ---- Tab 5: Store Requisitions ----
        buildDataSheet({
            name: 'Store Requisitions',
            title: 'Store Requisitions Register (Flow A — Internal Stock Out)',
            subtitle: 'Internal warehouse issues & Return-to-Store (RSN) budget credits',
            tabColor: 'FF0369A1',
            columns: [
                { header: 'Ref #', key: 'ref', width: 16, bold: true },
                { header: 'Date', key: 'date', width: 12 },
                { header: 'Department', key: 'department', width: 20 },
                { header: 'Status', key: 'status', width: 17, align: 'center' },
                { header: 'Requested By', key: 'requestedBy', width: 24 },
                { header: 'Approved By', key: 'approvedBy', width: 26 },
                { header: 'Items #', key: 'itemCount', type: 'int', width: 10 },
                { header: `Issued Value (${curr})`, key: 'issuedValue', type: 'money', width: 18 },
                { header: `Returned RSN (${curr})`, key: 'returnedRsn', type: 'money', width: 17 },
                { header: `Net Dept Charge (${curr})`, key: 'netDeptCharge', type: 'money', width: 18, bold: true },
                { header: 'Priority', key: 'priority', width: 11, align: 'center' },
                { header: 'Archived', key: 'archived', width: 10, align: 'center' },
                { header: 'Notes / Approval', key: 'notes', width: 36, wrap: true }
            ],
            rows: ds.reqRows,
            totalKeys: ['itemCount', 'issuedValue', 'returnedRsn', 'netDeptCharge'],
            statusKeys: ['status']
        });

        // ---- Tab 6: Service Orders (WO) ----
        buildDataSheet({
            name: 'Service Orders (WO)',
            title: 'Service & Maintenance Work Orders (Flow C)',
            subtitle: 'TV, Printer, DSTV, Lift, Car, HVAC & Generator contracts (no Store stock impact)',
            tabColor: 'FF4338CA',
            columns: [
                { header: 'Ref #', key: 'ref', width: 16, bold: true },
                { header: 'Date', key: 'date', width: 12 },
                { header: 'Category', key: 'category', width: 24 },
                { header: 'Service Type', key: 'serviceType', width: 20 },
                { header: 'Asset / Room / Plate', key: 'assetReference', width: 22 },
                { header: 'Department', key: 'department', width: 18 },
                { header: 'Status', key: 'status', width: 17, align: 'center' },
                { header: 'Provider / Vendor', key: 'vendor', width: 24 },
                { header: 'Payment Terms', key: 'paymentTerms', width: 22 },
                { header: 'Credit?', key: 'isCredit', width: 9, align: 'center' },
                { header: `Est. Total (${curr})`, key: 'estimated', type: 'money', width: 16 },
                { header: `Actual Cost (${curr})`, key: 'actualTotal', type: 'money', width: 16, bold: true },
                { header: `Variance (${curr})`, key: 'variance', type: 'money', width: 15 },
                { header: `WHT (${curr})`, key: 'whtAmount', type: 'money', width: 14 },
                { header: `Net Payable (${curr})`, key: 'netPayable', type: 'money', width: 16 },
                { header: `Paid (${curr})`, key: 'paid', type: 'money', width: 14 },
                { header: `Balance Due (${curr})`, key: 'balanceDue', type: 'money', width: 16 },
                { header: 'Payment Status', key: 'paymentStatus', width: 16, align: 'center' },
                { header: 'Next Due / Renewal', key: 'nextServiceDue', width: 16 },
                { header: 'Mileage / Meter', key: 'mileage', width: 14 },
                { header: 'Notes', key: 'notes', width: 32, wrap: true }
            ],
            rows: ds.svcRows,
            totalKeys: ['estimated', 'actualTotal', 'variance', 'whtAmount', 'netPayable', 'paid', 'balanceDue'],
            statusKeys: ['status', 'paymentStatus']
        });

        // ---- Tab 7: AP & Unpaid Credits ----
        buildDataSheet({
            name: 'AP & Unpaid Credits',
            title: 'Accounts Payable & Unpaid Credit Tracker',
            subtitle: 'Sorted by urgency: Overdue first, then Unpaid Credit, Partially Paid, Non-Credit, and Paid',
            tabColor: 'FFB45309',
            columns: [
                { header: 'Ref #', key: 'ref', width: 16, bold: true },
                { header: 'Flow', key: 'flow', width: 14 },
                { header: 'Date', key: 'date', width: 12 },
                { header: 'Department', key: 'department', width: 18 },
                { header: 'Vendor / Provider', key: 'vendor', width: 25 },
                { header: 'Order Status', key: 'orderStatus', width: 17, align: 'center' },
                { header: 'Payment Terms', key: 'paymentTerms', width: 24 },
                { header: 'Type', key: 'creditType', width: 12, align: 'center' },
                { header: 'Due Date', key: 'dueDate', width: 12 },
                { header: `Net Payable (${curr})`, key: 'netPayable', type: 'money', width: 16 },
                { header: `WHT (${curr})`, key: 'whtAmount', type: 'money', width: 13 },
                { header: `RTV Credit (${curr})`, key: 'rtvCredit', type: 'money', width: 14 },
                { header: `Paid (${curr})`, key: 'paid', type: 'money', width: 15 },
                { header: `Balance Due (${curr})`, key: 'balanceDue', type: 'money', width: 16, bold: true },
                { header: 'Payment Status', key: 'paymentStatus', width: 16, align: 'center' },
                { header: 'Last Payment Ref', key: 'lastPaymentRef', width: 18 },
                { header: 'Last Paid Date', key: 'lastPaymentDate', width: 14 }
            ],
            rows: ds.apRows,
            totalKeys: ['netPayable', 'whtAmount', 'rtvCredit', 'paid', 'balanceDue'],
            statusKeys: ['orderStatus', 'paymentStatus']
        });

        // ---- Tab 8: All Line Items (1 row per item — Pivot Table Ready!) ----
        buildDataSheet({
            name: 'All Line Items',
            title: 'Itemized Line-Item Ledger (1 Row per Item)',
            subtitle: 'Clean SKU-level detail ready for Excel filtering, sorting, and Pivot Tables',
            tabColor: 'FF334155',
            columns: [
                { header: 'Ref #', key: 'ref', width: 16, bold: true },
                { header: 'Date', key: 'date', width: 12 },
                { header: 'Flow', key: 'flow', width: 14 },
                { header: 'Department', key: 'department', width: 18 },
                { header: 'Order Status', key: 'status', width: 16, align: 'center' },
                { header: 'Vendor / Source', key: 'vendor', width: 22 },
                { header: 'Item / Service Name', key: 'itemName', width: 26, bold: true },
                { header: 'Specification', key: 'specification', width: 22, wrap: true },
                { header: 'Unit', key: 'unit', width: 13 },
                { header: 'Orig. Qty', key: 'origQty', type: 'qty', width: 11 },
                { header: 'Final Qty', key: 'finalQty', type: 'qty', width: 11 },
                { header: 'Received', key: 'receivedQty', type: 'qty', width: 11 },
                { header: 'Issued', key: 'issuedQty', type: 'qty', width: 11 },
                { header: 'Returned', key: 'returnedQty', type: 'qty', width: 11 },
                { header: `Unit Price (${curr})`, key: 'unitPrice', type: 'money', width: 15 },
                { header: `Line Total (${curr})`, key: 'lineTotal', type: 'money', width: 16, bold: true },
                { header: 'Line State', key: 'itemState', width: 15, align: 'center' }
            ],
            rows: ds.lineItemRows,
            totalKeys: ['origQty', 'finalQty', 'receivedQty', 'issuedQty', 'returnedQty', 'lineTotal'],
            statusKeys: ['status', 'itemState']
        });

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        saveBlobFile(blob, `${safeHotel}_Executive_Report_${dateTag}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        showNotification(`Excel report exported (8 organized sheets, ${activeList.length} records)!`);
    } catch (err) {
        console.error('Excel export failed:', err);
        showNotification("Excel export failed. See console for details.", true);
    }
}

// ============================================================================
// Low-Stock Quick Order
// ============================================================================

/**
 * Finds all inventory items below minimum stock level and auto-populates
 * a new Purchase Order (Restock) with those items and unit metadata.
 */
export function handleQuickOrderLowStock() {
    const lowStockItems = getScopedLowStockItems(state.inventoryItemsCache || []);

    if (lowStockItems.length === 0) {
        showNotification("No low-stock items to reorder. All stock levels are healthy!", false);
        return;
    }

    // Navigate to the new-request section
    showSection('new-request');

    if (hasHotelWideStockVisibility(state.userRole)) {
        const reqDeptHidden = document.getElementById('req-department');
        if (reqDeptHidden) reqDeptHidden.value = 'Store';
        const reqDeptDisplay = document.getElementById('req-dept-display');
        if (reqDeptDisplay) reqDeptDisplay.textContent = 'Store (Warehouse)';
    }

    // Select Purchase Order (Supplier Restock) type after Store dept is set
    const reqTypePo = document.getElementById('req-type-po');
    if (reqTypePo) reqTypePo.checked = true;
    syncReqTypeUI('Purchase Order');

    // Clear existing item rows
    const container = document.getElementById('items-container');
    if (!container) return;
    container.innerHTML = '';

    // Add a row for each low-stock item and pre-fill unit/price metadata
    const curr = getHotelSettings().currency;
    lowStockItems.forEach(item => {
        addRequestItemRow();
        const rows = container.querySelectorAll('.item-row');
        const lastRow = rows[rows.length - 1];

        const nameInput = lastRow.querySelector('.item-name');
        const quantityInput = lastRow.querySelector('.item-quantity');
        const priceInput = lastRow.querySelector('.item-price');
        const subtotalSpan = lastRow.querySelector('.item-subtotal');

        const deficit = Number(item.min || 0) - Number(item.stock || 0);
        const qty = Math.max(Math.ceil(deficit), 1);

        if (nameInput) nameInput.value = item.name;
        handleItemRowNameChange(lastRow);
        if (quantityInput) quantityInput.value = qty;
        const unitPrice = parseFloat(priceInput?.value) || Number(item.price || 0);
        if (subtotalSpan) subtotalSpan.textContent = formatMoney(unitPrice * qty, curr);
    });

    updateTotalCost();

    const notesField = document.getElementById('req-notes');
    if (notesField) {
        notesField.value = `Auto-generated restock order for ${lowStockItems.length} low-stock item(s).`;
    }

    showNotification(`${lowStockItems.length} low-stock item(s) added to new Purchase Order. Review and submit.`, false);
}

// ============================================================================
// Hotel Settings & Permissions Actions
// ============================================================================

/**
 * Saves white-label hotel identity, currency, address, and voucher footer to Firestore settings/general.
 */
export function handleHotelLogoFileSelect(e) {
    const file = e?.target?.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type || '')) {
        showNotification("Please select a PNG, JPG, or WebP logo image.", true);
        e.target.value = '';
        return;
    }
    const reader = new FileReader();
    reader.onload = () => {
        const img = new Image();
        img.onload = () => {
            const maxW = 240;
            const maxH = 120;
            const scale = Math.min(1, maxW / img.width, maxH / img.height);
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const dataUrl = canvas.toDataURL('image/png');
            if (!isSafeLogoDataUrl(dataUrl)) {
                showNotification("Logo image is too large after resizing. Please pick a simpler image.", true);
                return;
            }
            const hidden = document.getElementById('setting-hotel-logo-data');
            const preview = document.getElementById('setting-hotel-logo-preview');
            const clearBtn = document.getElementById('clear-hotel-logo-btn');
            if (hidden) hidden.value = dataUrl;
            if (preview) { preview.src = dataUrl; preview.classList.remove('hidden'); }
            if (clearBtn) clearBtn.classList.remove('hidden');
            showNotification("Logo staged — click Save Settings to apply to all vouchers.");
        };
        img.onerror = () => showNotification("Could not read image file.", true);
        img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
}

export function handleClearHotelLogo() {
    const hidden = document.getElementById('setting-hotel-logo-data');
    const preview = document.getElementById('setting-hotel-logo-preview');
    const fileInp = document.getElementById('setting-hotel-logo-file');
    const clearBtn = document.getElementById('clear-hotel-logo-btn');
    if (hidden) hidden.value = '';
    if (fileInp) fileInp.value = '';
    if (preview) { preview.removeAttribute('src'); preview.classList.add('hidden'); }
    if (clearBtn) clearBtn.classList.add('hidden');
}

export async function handleSaveHotelSettings(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_settings')) {
        showNotification("You do not have permission to configure hotel settings.", true);
        return;
    }

    const hotelName = (document.getElementById('setting-hotel-name')?.value || '').trim();
    const hotelSubtitle = (document.getElementById('setting-hotel-subtitle')?.value || '').trim();
    const currency = (document.getElementById('setting-currency')?.value || '').trim();
    const hotelAddress = (document.getElementById('setting-hotel-address')?.value || '').trim();
    const receivingStoreName = (document.getElementById('setting-receiving-store')?.value || 'Central Store').trim() || 'Central Store';
    const rawStoreLocs = (document.getElementById('setting-store-locations')?.value || '').trim();
    const storeLocations = rawStoreLocs
        ? Array.from(new Set(rawStoreLocs.split(',').map(s => s.trim()).filter(Boolean)))
        : [...DEFAULT_STORE_LOCATIONS];
    const voucherTheme = document.getElementById('setting-voucher-theme')?.value === 'green' ? 'green' : 'navy';
    const hotelLogoDataUrl = (document.getElementById('setting-hotel-logo-data')?.value || '').trim();
    const footerNote = (document.getElementById('setting-footer-note')?.value || '').trim();
    const taxLabel = (document.getElementById('setting-tax-label')?.value || 'VAT').trim() || 'VAT';
    const defaultTaxRate = Math.max(0, Math.min(100, parseFloat(document.getElementById('setting-default-tax')?.value) || 0));
    const defaultWhtRate = Math.max(0, Math.min(100, parseFloat(document.getElementById('setting-default-wht')?.value) || 0));
    const rfqThreshRaw = document.getElementById('setting-rfq-threshold')?.value;
    const rfqThresholdAmount = Math.max(0, rfqThreshRaw === '' || rfqThreshRaw === undefined ? 25000 : (parseFloat(rfqThreshRaw) || 0));
    const approvalTier1Max = Math.max(0, parseFloat(document.getElementById('setting-approval-tier1')?.value) || 0);
    const showEthiopianCalendar = document.getElementById('setting-show-ec-dates')?.checked !== false;
    const priceToleranceRaw = document.getElementById('setting-price-tolerance')?.value;
    const priceAmendmentTolerancePct = Math.max(0, Math.min(100, priceToleranceRaw === '' || priceToleranceRaw === undefined ? 5 : (parseFloat(priceToleranceRaw) || 0)));
    const budgetIncludeRequisitions = document.getElementById('setting-budget-reqs')?.checked !== false;
    const budgetExcludeStoreRestock = document.getElementById('setting-budget-exclude-restock')?.checked !== false;
    const budgetCarryoverEnabled = document.getElementById('setting-budget-carryover')?.checked === true;

    if (!hotelName || !currency) {
        showNotification("Hotel Name and Currency Label are required.", true);
        return;
    }
    if (!isSafeLogoDataUrl(hotelLogoDataUrl)) {
        showNotification("Invalid or oversized hotel logo data.", true);
        return;
    }

    showLoadingOverlay();
    try {
        const payload = {
            hotelName,
            hotelSubtitle,
            currency,
            hotelAddress,
            receivingStoreName,
            storeLocations,
            voucherTheme,
            hotelLogoDataUrl,
            taxLabel,
            defaultTaxRate,
            defaultWhtRate,
            rfqThresholdAmount,
            approvalTier1Max,
            showEthiopianCalendar,
            priceAmendmentTolerancePct,
            budgetIncludeRequisitions,
            budgetExcludeStoreRestock,
            budgetCarryoverEnabled,
            footerNote: footerNote || DEFAULT_HOTEL_SETTINGS.footerNote,
            updatedAt: serverTimestamp(),
            updatedBy: state.userId || 'admin'
        };
        await setDoc(doc(state.db, 'settings', 'general'), payload, { merge: true });
        state.hotelSettings = {
            ...DEFAULT_HOTEL_SETTINGS,
            hotelName, hotelSubtitle, currency, hotelAddress, receivingStoreName, storeLocations, voucherTheme, hotelLogoDataUrl,
            taxLabel, defaultTaxRate, defaultWhtRate, rfqThresholdAmount, approvalTier1Max, showEthiopianCalendar, priceAmendmentTolerancePct, budgetIncludeRequisitions, budgetExcludeStoreRestock, budgetCarryoverEnabled,
            footerNote: payload.footerNote
        };
        writeAuditLog({ action: 'SETTINGS_UPDATED', entityType: 'settings', entityId: 'general', summary: `Updated hotel settings (${hotelName}, ${currency}, VAT ${defaultTaxRate}%, WHT ${defaultWhtRate}%, RFQ >= ${rfqThresholdAmount})` });
        applyHotelBranding();
        syncReqTypeUI();
        renderBudgets(state.budgetsCache, state.allRequestsCache);
        showNotification("Hotel identity & procurement rules updated!");
    } catch (error) {
        console.error("Error saving hotel branding settings:", error);
        showNotification("Failed to save hotel settings.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Atomically reserves the next sequential PO-YYYY-NNNN / REQ-YYYY-NNNN number
 * inside Firestore and writes the new request document in the same transaction.
 */
async function createRequestWithSequentialNumber(newRequest, typeOrIsPO) {
    const year = new Date().getFullYear();
    const isSvc = typeOrIsPO === 'service' || typeOrIsPO === 'WO' || typeOrIsPO === 'Service Order';
    const counterKey = isSvc ? 'WO' : (typeOrIsPO ? 'PO' : 'REQ');
    const counterRef = doc(state.db, 'counters', `requests_${year}`);
    const newReqRef = doc(collection(state.db, 'requests'));
    const requestNumber = await runTransaction(state.db, async (tx) => {
        const snap = await tx.get(counterRef);
        const prevPO = snap.exists() ? Math.max(0, Math.floor(Number(snap.data()?.PO || 0))) : 0;
        const prevREQ = snap.exists() ? Math.max(0, Math.floor(Number(snap.data()?.REQ || 0))) : 0;
        const prevWO = snap.exists() ? Math.max(0, Math.floor(Number(snap.data()?.WO || 0))) : 0;
        const nextPO = counterKey === 'PO' ? prevPO + 1 : prevPO;
        const nextREQ = counterKey === 'REQ' ? prevREQ + 1 : prevREQ;
        const nextWO = counterKey === 'WO' ? prevWO + 1 : prevWO;
        const nextSeq = counterKey === 'WO' ? nextWO : (counterKey === 'PO' ? nextPO : nextREQ);
        const formatted = formatRequestNumber(typeOrIsPO, year, nextSeq);
        tx.set(counterRef, {
            PO: nextPO,
            REQ: nextREQ,
            WO: nextWO,
            year,
            updatedAt: serverTimestamp()
        }, { merge: true });
        tx.set(newReqRef, {
            ...newRequest,
            requestNumber: formatted,
            archived: false
        });
        return formatted;
    });
    return { docRef: newReqRef, requestNumber };
}

/**
 * Optional fire-and-forget EmailJS alert (Spark-compatible; no backend SMTP needed).
 */
export async function sendEmailNotificationIfEnabled({ toEmail, subject, message, requestRef }) {
    try {
        const payload = buildEmailNotificationPayload({
            config: state.emailConfig || {},
            toEmail,
            subject,
            message,
            requestRef
        });
        if (!payload) return false;
        const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        if (!res.ok) {
            console.warn('EmailJS notification returned HTTP', res.status);
            return false;
        }
        return true;
    } catch (err) {
        console.warn('Optional EmailJS notification skipped:', err?.message || err);
        return false;
    }
}

/**
 * Saves non-secret unsigned Cloudinary settings for direct PO attachment uploads (settings/attachments).
 */
export async function handleSaveAttachmentsConfig(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_settings')) {
        showNotification("You don't have permission to configure attachments.", true);
        return;
    }
    const cloudName = (document.getElementById('attach-cloud-name')?.value || '').trim();
    const uploadPreset = (document.getElementById('attach-upload-preset')?.value || '').trim();
    const folder = (document.getElementById('attach-cloud-folder')?.value || 'hotel-po-attachments').trim() || 'hotel-po-attachments';
    if (!cloudName || !uploadPreset) {
        showNotification("Both Cloudinary Cloud Name and Unsigned Upload Preset are required.", true);
        return;
    }
    showLoadingOverlay();
    try {
        await setDoc(doc(state.db, 'settings', 'attachments'), {
            cloudName,
            uploadPreset,
            folder,
            updatedAt: serverTimestamp(),
            updatedBy: state.userId || 'admin'
        }, { merge: true });
        state.attachmentsConfig = { cloudName, uploadPreset, folder };
        renderAttachmentsConfigUI();
        showNotification("Cloudinary PO attachments configured!");
    } catch (err) {
        console.error("Error saving attachments config:", err);
        showNotification("Failed to save Cloudinary attachments settings.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Saves optional EmailJS public configuration for Spark-free email alerts (settings/email).
 */
export async function handleSaveEmailConfig(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_settings')) {
        showNotification("You don't have permission to configure email alerts.", true);
        return;
    }
    const enabled = document.getElementById('email-enabled')?.checked === true;
    const serviceId = (document.getElementById('email-service-id')?.value || '').trim();
    const templateId = (document.getElementById('email-template-id')?.value || '').trim();
    const publicKey = (document.getElementById('email-public-key')?.value || '').trim();
    const gmEmail = (document.getElementById('email-gm-address')?.value || '').trim();
    const financeEmail = (document.getElementById('email-finance-address')?.value || '').trim();
    if (enabled && (!serviceId || !templateId || !publicKey)) {
        showNotification("Enter EmailJS Service ID, Template ID, and Public Key before enabling alerts.", true);
        return;
    }
    showLoadingOverlay();
    try {
        await setDoc(doc(state.db, 'settings', 'email'), {
            enabled,
            serviceId,
            templateId,
            publicKey,
            gmEmail,
            financeEmail,
            updatedAt: serverTimestamp(),
            updatedBy: state.userId || 'admin'
        }, { merge: true });
        state.emailConfig = { enabled, serviceId, templateId, publicKey, gmEmail, financeEmail };
        renderEmailConfigUI();
        showNotification(enabled ? "EmailJS notifications enabled!" : "EmailJS settings saved (disabled).");
    } catch (err) {
        console.error("Error saving email config:", err);
        showNotification("Failed to save EmailJS settings.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Applies positive unused balances from the previous month onto the current month's budgets.
 */
export async function handleApplyBudgetCarryover() {
    if (!hasPermission(state.userRole, 'manage_budgets')) {
        showNotification("You don't have permission to manage budgets.", true);
        return;
    }
    const cfg = getHotelSettings();
    if (cfg.budgetCarryoverEnabled !== true) {
        showNotification("Enable 'Monthly Budget Carryover' in Settings first, then save settings.", true);
        return;
    }
    const now = new Date();
    const currentPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const curMonthBudgets = (state.budgetsCache || []).filter(b => b.month === currentPeriod);
    if (curMonthBudgets.length === 0) {
        showNotification(`Set at least one department budget for ${currentPeriod} before applying carryover.`, true);
        return;
    }
    const liveSpendMap = computeMonthlyBudgetSpendMap(state.allRequestsCache || [], cfg);
    showLoadingOverlay();
    try {
        const batch = writeBatch(state.db);
        let appliedCount = 0;
        curMonthBudgets.forEach(b => {
            const { amount, fromPeriod } = computeBudgetCarryoverAmount({
                department: b.department,
                period: currentPeriod,
                budgets: state.budgetsCache || [],
                liveSpendMap
            });
            batch.set(doc(state.db, 'budgets', b.id), {
                carryoverAmount: amount,
                carryoverFromPeriod: fromPeriod,
                carryoverAppliedAt: serverTimestamp()
            }, { merge: true });
            if (amount > 0) appliedCount += 1;
        });
        await batch.commit();
        showNotification(`Applied carryover for ${currentPeriod} (${appliedCount} department(s) had unused positive balance).`);
    } catch (err) {
        console.error("Error applying budget carryover:", err);
        showNotification("Failed to apply monthly budget carryover.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Creates a single Pending Restock Purchase Order for low-stock items not already on an open PO.
 * Always requires General Manager approval (never bypasses spend controls).
 */
export async function handleGenerateReplenishmentPO() {
    if (!hasPermission(state.userRole, 'create_request')) {
        showNotification("You don't have permission to create Purchase Orders.", true);
        return;
    }
    const { suggestions, skippedOpenCount } = computeReplenishmentSuggestions({
        inventoryItems: state.inventoryItemsCache || [],
        requests: state.allRequestsCache || []
    });
    if (suggestions.length === 0) {
        showNotification(skippedOpenCount > 0 ? "All low-stock items are already covered by an open Purchase Order." : "All stock levels are healthy!", false);
        return;
    }
    const cfg = getHotelSettings();
    const items = suggestions.map(s => ({
        itemId: s.item.id || null,
        name: s.item.name,
        quantity: s.suggestedQty,
        unit: s.item.unit || 'Pcs',
        price: Number(s.item.price || 0),
        estimatedPrice: Number(s.item.price || 0),
        priceUnknown: Number(s.item.price || 0) <= 0
    }));
    const taxRate = Number(cfg.defaultTaxRate) > 0 ? Number(cfg.defaultTaxRate) : 15;
    const totals = computeRequestTotals({ items, taxRate, discountAmount: 0, taxIncluded: true });
    const requiredByDate = new Date();
    requiredByDate.setDate(requiredByDate.getDate() + 3);
    const newRequest = {
        requestType: 'Purchase Order',
        forDepartmentUse: false,
        isRestockOrder: true,
        department: 'Store',
        priority: 'High',
        requiredBy: getLocalDateIsoString(requiredByDate),
        notes: `Auto-generated replenishment draft covering ${items.length} low-stock item(s)${skippedOpenCount > 0 ? ` (${skippedOpenCount} already on open PO)` : ''}.`,
        items,
        hasUnquotedItems: items.some(i => i.priceUnknown),
        unquotedItemCount: items.filter(i => i.priceUnknown).length,
        subtotalCost: totals.subtotal,
        discountAmount: 0,
        taxRate: totals.taxRate,
        taxIncluded: true,
        taxLabel: cfg.taxLabel || 'VAT',
        taxAmount: totals.taxAmount,
        totalCost: totals.totalCost,
        status: 'Pending',
        createdAt: serverTimestamp(),
        createdBy: state.userId,
        createdByEmail: state.auth.currentUser.email
    };
    showLoadingOverlay();
    try {
        const { docRef, requestNumber } = await createRequestWithSequentialNumber(newRequest, true);
        const optimisticRecord = { id: docRef.id, ...newRequest, requestNumber, createdAt: Timestamp.fromDate(new Date()) };
        state.activeRequestsCache = [optimisticRecord, ...(state.activeRequestsCache || []).filter(r => r.id !== docRef.id)];
        state.monthRequestsCache = [optimisticRecord, ...(state.monthRequestsCache || []).filter(r => r.id !== docRef.id)];
        state.allRequestsCache = rebuildMergedRequestsCache(state);
        renderReplenishmentBanner();
        await createInAppNotification({
            recipientRole: 'General Manager',
            title: `Auto-Replenishment Draft ${requestNumber}`,
            message: `${state.auth.currentUser.email} generated ${requestNumber} for ${items.length} low-stock item(s). Awaiting GM approval.`,
            type: 'new_request',
            requestId: docRef.id,
            requestType: 'Purchase Order',
            department: 'Store'
        });
        showNotification(`Draft Restock PO ${requestNumber} created for ${items.length} item(s) — awaiting GM approval!`);
    } catch (err) {
        console.error("Error generating replenishment PO:", err);
        showNotification("Failed to create replenishment PO draft.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Archives or restores a single terminal request (Issued, Received, Rejected, Cancelled).
 */
export async function handleToggleArchiveRequest(reqId, shouldArchive) {
    if (!hasPermission(state.userRole, 'archive_requests')) {
        showNotification("You don't have permission to archive or restore requests.", true);
        return;
    }
    const existing = (state.allRequestsCache || []).find(r => r.id === reqId);
    if (!existing || (shouldArchive && !isRequestArchivable(existing))) {
        showNotification("Only completed, rejected, or cancelled requests can be archived.", true);
        return;
    }
    showLoadingOverlay();
    try {
        const patch = {
            archived: Boolean(shouldArchive),
            archivedAt: shouldArchive ? serverTimestamp() : null,
            archivedBy: shouldArchive ? state.userId : null,
            archivedByEmail: shouldArchive ? (state.auth?.currentUser?.email || '') : null
        };
        await updateDoc(doc(state.db, 'requests', reqId), patch);
        patchRequestInCaches(reqId, { ...patch, archivedAt: shouldArchive ? new Date().toISOString() : null });
        hideRequestDetailsModal();
        renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
        if (state.reportsRangeLoaded) applyReportFilters();
        showNotification(shouldArchive ? `${getDisplayRequestRef(existing)} archived.` : `${getDisplayRequestRef(existing)} restored.`);
    } catch (err) {
        console.error("Error toggling archive status:", err);
        showNotification("Failed to update archive state.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Bulk-archives up to 100 terminal requests created on or before the selected cutoff date (Spark-safe).
 */
export async function handleBulkArchiveRequests() {
    if (!hasPermission(state.userRole, 'archive_requests')) {
        showNotification("You don't have permission to archive closed requests.", true);
        return;
    }
    const cutoffStr = document.getElementById('archive-cutoff-date')?.value || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cutoffStr)) {
        showNotification("Please choose a valid cutoff date first.", true);
        return;
    }
    const [y, m, d] = cutoffStr.split('-').map(Number);
    const cutoffEnd = new Date(y, m - 1, d, 23, 59, 59, 999);
    showLoadingOverlay();
    try {
        const q = query(
            collection(state.db, 'requests'),
            where('createdAt', '<=', Timestamp.fromDate(cutoffEnd)),
            orderBy('createdAt', 'asc'),
            limit(100)
        );
        const snap = await getDocs(q);
        const targets = snap.docs.filter(docSnap => {
            const data = docSnap.data();
            return ARCHIVABLE_STATUSES.includes(data.status) && data.archived !== true;
        });
        if (targets.length === 0) {
            showNotification("No unarchived completed/rejected/cancelled requests found on or before that date.");
            return;
        }
        const batch = writeBatch(state.db);
        const userEmail = state.auth?.currentUser?.email || '';
        targets.forEach(docSnap => {
            batch.update(docSnap.ref, {
                archived: true,
                archivedAt: serverTimestamp(),
                archivedBy: state.userId,
                archivedByEmail: userEmail
            });
            patchRequestInCaches(docSnap.id, { archived: true, archivedByEmail: userEmail });
        });
        await batch.commit();
        renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
        if (state.reportsRangeLoaded) applyReportFilters();
        showNotification(`Archived ${targets.length} closed request(s). Use 'Show Archived' to view them anytime.`);
    } catch (err) {
        console.error("Error bulk archiving requests:", err);
        showNotification("Failed to archive closed requests.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Adds a new department to Firestore.
 */
export async function handleAddDepartment(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_departments')) {
        showNotification("You do not have permission to manage hotel departments.", true);
        return;
    }

    const input = document.getElementById('new-dept-name');
    if (!input) return;
    const deptName = input.value.trim();

    if (!deptName) {
        showNotification("Department name cannot be empty.", true);
        return;
    }

    // Check duplicate
    const activeDepts = getActiveDepartments();
    if (activeDepts.some(d => d.toLowerCase() === deptName.toLowerCase())) {
        showNotification(`Department "${deptName}" already exists.`, true);
        return;
    }

    showLoadingOverlay();
    try {
        await setDoc(doc(state.db, 'departments', deptName), {
            name: deptName,
            createdAt: serverTimestamp(),
            createdBy: state.userId || 'system'
        });
        input.value = '';
        showNotification(`Department "${deptName}" added successfully!`);
    } catch (error) {
        console.error("Error adding department:", error);
        showNotification("Failed to add department.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Deletes a department from Firestore after user confirmation.
 */
export async function handleDeleteDepartment(deptName) {
    if (!hasPermission(state.userRole, 'manage_departments')) {
        showNotification("You do not have permission to delete departments.", true);
        return;
    }

    const usersInDept = (state.allUsersCache || []).filter(u => u.department === deptName);
    const reqsInDept = (state.allRequestsCache || []).filter(r => r.department === deptName);

    let warning = `Are you sure you want to delete department "${deptName}"?`;
    if (usersInDept.length > 0 || reqsInDept.length > 0) {
        warning += ` Note: ${usersInDept.length} staff member(s) and ${reqsInDept.length} request(s) are linked to this department.`;
    }

    showConfirmModal(warning, async () => {
        showLoadingOverlay();
        try {
            await deleteDoc(doc(state.db, 'departments', deptName));
            showNotification(`Department "${deptName}" deleted.`);
        } catch (error) {
            console.error("Error deleting department:", error);
            showNotification("Failed to delete department.", true);
        } finally {
            hideLoadingOverlay();
        }
    });
}

/**
 * Saves customized role permissions matrix (including custom & department roles) to Firestore settings/permissions.
 */
export async function handleSaveRolePermissions(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_roles_permissions')) {
        showNotification("You do not have permission to configure role permissions.", true);
        return;
    }

    showLoadingOverlay();
    try {
        const matrixForm = document.getElementById('permissions-matrix-form');
        if (!matrixForm) return;

        const activeRoles = getActiveRoles();
        const updatedPermissions = { ...(state.rolePermissions || {}) };
        activeRoles.forEach(r => { updatedPermissions[r] = []; });

        const checkboxes = matrixForm.querySelectorAll('.perm-checkbox');
        checkboxes.forEach(cb => {
            const role = cb.dataset.role;
            const perm = cb.dataset.permission;
            if (cb.checked && role && perm) {
                if (!updatedPermissions[role]) updatedPermissions[role] = [];
                if (!updatedPermissions[role].includes(perm)) {
                    updatedPermissions[role].push(perm);
                }
            }
        });

        // Keep fallback 'User' permissions if any accounts still use legacy 'User' role
        if (!Array.isArray(updatedPermissions['User'])) {
            updatedPermissions['User'] = [...(DEFAULT_ROLE_PERMISSIONS['User'] || ['create_request'])];
        }
        // Ensure System Administrator always retains ALL available permissions (safety guarantee)
        updatedPermissions['System Administrator'] = AVAILABLE_PERMISSIONS.map(p => p.id);

        await setDoc(doc(state.db, 'settings', 'permissions'), updatedPermissions);
        state.rolePermissions = updatedPermissions;
        clearPermissionsDirtyState();
        writeAuditLog({ action: 'PERMISSIONS_SAVED', entityType: 'settings', entityId: 'permissions', summary: `Saved RBAC permissions matrix across ${activeRoles.length} roles` });
        updateUIVisibility();
        showNotification("Role permissions updated successfully!");
    } catch (error) {
        console.error("Error saving role permissions:", error);
        showNotification("Failed to save permissions.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Adds a new custom or department role column into settings/roles and settings/permissions atomically.
 */
export async function handleAddRole(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_roles_permissions')) {
        showNotification("You do not have permission to add roles.", true);
        return;
    }
    const nameInput = document.getElementById('add-role-name-input');
    const cloneSelect = document.getElementById('add-role-clone-select');
    const rawName = (nameInput?.value || '').trim();
    if (!rawName) {
        showNotification("Please enter a role or department name.", true);
        nameInput?.focus();
        return;
    }
    if (rawName.length > 40) {
        showNotification("Role name must be 40 characters or fewer.", true);
        return;
    }
    const normalizedName = normalizeRole(rawName);
    const activeRoles = getActiveRoles();
    if (activeRoles.some(r => r.toLowerCase() === normalizedName.toLowerCase())) {
        showNotification(`Role "${normalizedName}" already exists (or maps to Storekeeper).`, true);
        return;
    }
    const cloneFrom = (cloneSelect?.value || '').trim();
    const initialPerms = cloneFrom && Array.isArray(state.rolePermissions?.[cloneFrom])
        ? [...state.rolePermissions[cloneFrom]]
        : (cloneFrom && Array.isArray(DEFAULT_ROLE_PERMISSIONS[cloneFrom])
            ? [...DEFAULT_ROLE_PERMISSIONS[cloneFrom]]
            : ['create_request']);

    showLoadingOverlay();
    try {
        const nextRoles = resolveActiveRoles([...activeRoles.filter(r => !isProtectedSystemRole(r)), normalizedName]);
        const nextPerms = { ...(state.rolePermissions || {}) };
        nextPerms[normalizedName] = initialPerms;
        nextPerms['System Administrator'] = AVAILABLE_PERMISSIONS.map(p => p.id);

        const batch = writeBatch(state.db);
        batch.set(doc(state.db, 'settings', 'roles'), { roles: nextRoles, updatedAt: serverTimestamp() });
        batch.set(doc(state.db, 'settings', 'permissions'), nextPerms);
        await batch.commit();

        state.rolesCache = nextRoles;
        state.rolePermissions = nextPerms;
        if (nameInput) nameInput.value = '';
        refreshRoleSelects();
        renderPermissionsMatrix();
        writeAuditLog({ action: 'ROLE_ADDED', entityType: 'settings', entityId: 'roles', summary: `Added role "${normalizedName}"${cloneFrom ? ` (copied from ${cloneFrom})` : ''}` });
        showNotification(`Role "${normalizedName}" added! Adjust its checkboxes and click Save Permissions.`);
    } catch (error) {
        console.error("Error adding role:", error);
        showNotification("Failed to add role.", true);
    } finally {
        hideLoadingOverlay();
    }
}

/**
 * Removes a role/department column from settings/roles (System Administrator is always protected).
 */
export function handleRemoveRole(roleName) {
    if (!hasPermission(state.userRole, 'manage_roles_permissions')) {
        showNotification("You do not have permission to remove roles.", true);
        return;
    }
    const target = normalizeRole(roleName);
    if (isProtectedSystemRole(target)) {
        showNotification("System Administrator is protected and cannot be removed.", true);
        return;
    }
    const activeUsersCount = (state.allUsersCache || []).filter(u =>
        u && u.status !== 'Deleted' && normalizeRole(u.role) === target
    ).length;
    const msg = activeUsersCount > 0
        ? `Remove "${target}" from the permissions matrix? (${activeUsersCount} active staff still hold this role — their permissions stay active until reassigned.)`
        : `Remove "${target}" column from the permissions matrix?`;

    showConfirmModal(msg, async () => {
        showLoadingOverlay();
        try {
            const nextRoles = resolveActiveRoles(getActiveRoles().filter(r => r !== target));
            await setDoc(doc(state.db, 'settings', 'roles'), { roles: nextRoles, updatedAt: serverTimestamp() });
            state.rolesCache = nextRoles;
            refreshRoleSelects();
            renderPermissionsMatrix();
            writeAuditLog({ action: 'ROLE_REMOVED', entityType: 'settings', entityId: 'roles', summary: `Removed role column "${target}" (${activeUsersCount} assigned staff)` });
            showNotification(`Role column "${target}" removed.`);
        } catch (error) {
            console.error("Error removing role:", error);
            showNotification("Failed to remove role.", true);
        } finally {
            hideLoadingOverlay();
        }
    });
}

/**
 * Replaces the generic 'User' column with all active hotel departments (copying 'User' permissions).
 * Keeps fallback 'User' permissions in Firestore so existing accounts continue working until migrated.
 */
export function handleReplaceUserWithDepartments() {
    if (!hasPermission(state.userRole, 'manage_roles_permissions')) {
        showNotification("You do not have permission to modify role levels.", true);
        return;
    }
    const depts = getActiveDepartments();
    if (!depts.length) {
        showNotification("No hotel departments found to convert into roles.", true);
        return;
    }
    const preview = buildDepartmentRolesReplacement({
        currentRoles: getActiveRoles(),
        departments: depts,
        currentPermissions: state.rolePermissions || {}
    });
    const addedNote = preview.addedDeptRoles.length > 0
        ? `Adding: ${preview.addedDeptRoles.join(', ')}. `
        : 'All departments are already present. ';
    showConfirmModal(
        `Replace generic "User" column with your hotel departments? ${addedNote}(Note: Store maps to Storekeeper. Existing "User" staff keep access until migrated.)`,
        async () => {
            showLoadingOverlay();
            try {
                const batch = writeBatch(state.db);
                batch.set(doc(state.db, 'settings', 'roles'), { roles: preview.roles, updatedAt: serverTimestamp() });
                batch.set(doc(state.db, 'settings', 'permissions'), preview.permissions);
                await batch.commit();

                state.rolesCache = preview.roles;
                state.rolePermissions = preview.permissions;
                refreshRoleSelects();
                renderPermissionsMatrix();
                writeAuditLog({ action: 'ROLES_REPLACED_WITH_DEPTS', entityType: 'settings', entityId: 'roles', summary: `Replaced "User" with ${preview.addedDeptRoles.length} department roles` });
                showNotification(`Replaced "User" with department role columns (${preview.addedDeptRoles.length} added).`);
            } catch (error) {
                console.error("Error replacing User role with departments:", error);
                showNotification("Failed to update role columns.", true);
            } finally {
                hideLoadingOverlay();
            }
        }
    );
}

/**
 * Batch-updates active staff accounts currently assigned to generic role 'User'
 * so their role matches their assigned hotel Department (Store -> Storekeeper).
 */
export function handleMigrateUserStaffToDepartments() {
    if (!hasPermission(state.userRole, 'manage_users')) {
        showNotification("You need Manage Staff Accounts permission to migrate user roles.", true);
        return;
    }
    const targets = (state.allUsersCache || []).filter(u =>
        u && u.status !== 'Deleted' && normalizeRole(u.role) === 'User' && String(u.department || '').trim()
    ).slice(0, 400);
    if (targets.length === 0) {
        showNotification("No active staff accounts are currently assigned to generic 'User'.");
        return;
    }
    showConfirmModal(
        `Update ${targets.length} active staff account(s) from role "User" to match their Department (e.g. Kitchen, Housekeeping; Store → Storekeeper)?`,
        async () => {
            showLoadingOverlay();
            try {
                const batch = writeBatch(state.db);
                let count = 0;
                targets.forEach(u => {
                    const nextRole = normalizeRole(u.department);
                    if (!nextRole || isProtectedSystemRole(nextRole)) return;
                    batch.update(doc(state.db, 'users', u.id), { role: nextRole });
                    count += 1;
                });
                if (count === 0) {
                    showNotification("No eligible accounts to migrate.");
                    return;
                }
                await batch.commit();
                writeAuditLog({ action: 'USER_ROLES_MIGRATED', entityType: 'user', entityId: 'batch', summary: `Migrated ${count} generic "User" accounts to department roles` });
                showNotification(`Migrated ${count} staff account(s) to their department role!`);
            } catch (error) {
                console.error("Error migrating User accounts:", error);
                showNotification("Failed to migrate staff accounts.", true);
            } finally {
                hideLoadingOverlay();
            }
        }
    );
}

/**
 * Resets built-in role permissions to standard hotel defaults while preserving custom/department role columns.
 */
export function handleResetRolePermissions() {
    if (!hasPermission(state.userRole, 'manage_roles_permissions')) {
        showNotification("You do not have permission to configure role permissions.", true);
        return;
    }

    showConfirmModal("Reset built-in roles to standard hotel defaults? Custom/department role columns will keep ['create_request'] so nobody loses access.", async () => {
        showLoadingOverlay();
        try {
            const nextPerms = { ...DEFAULT_ROLE_PERMISSIONS };
            getActiveRoles().forEach(r => {
                if (!nextPerms[r]) nextPerms[r] = ['create_request'];
            });
            await setDoc(doc(state.db, 'settings', 'permissions'), nextPerms);
            state.rolePermissions = nextPerms;
            clearPermissionsDirtyState();
            writeAuditLog({ action: 'PERMISSIONS_RESET', entityType: 'settings', entityId: 'permissions', summary: 'Reset RBAC permissions matrix to hotel defaults' });
            updateUIVisibility();
            renderPermissionsMatrix();
            showNotification("Role permissions reset to hotel defaults.");
        } catch (error) {
            console.error("Error resetting permissions:", error);
            showNotification("Failed to reset permissions.", true);
        } finally {
            hideLoadingOverlay();
        }
    });
}

// ============================================================================
// Notification Actions
// ============================================================================

/**
 * Marks all notifications visible to the current user as read.
 */
export async function handleMarkAllNotificationsRead() {
    if (!state.userId) return;
    try {
        const unreadNotifs = (state.notificationsCache || []).filter(n => {
            const isTarget = isNotificationVisibleToUser(n, {
                userId: state.userId,
                userRole: state.userRole,
                userDepartment: state.userDepartment
            });
            const isRead = Array.isArray(n.readBy) && n.readBy.includes(state.userId);
            return isTarget && !isRead;
        });

        for (const notif of unreadNotifs) {
            await updateDoc(doc(state.db, 'notifications', notif.id), {
                readBy: arrayUnion(state.userId)
            });
        }
        showNotification("All notifications marked as read.");
    } catch (err) {
        console.error("Error marking notifications as read:", err);
    }
}

/**
 * Handles clicking a notification: marks it read and navigates directly to the relevant action or request.
 */
export async function handleNotificationClick(notifId, requestId) {
    if (!state.userId || !notifId) return;
    try {
        await updateDoc(doc(state.db, 'notifications', notifId), {
            readBy: arrayUnion(state.userId)
        });
    } catch (e) {
        console.warn("Could not mark notification read:", e);
    }

    if (requestId) {
        const req = (state.allRequestsCache || []).find(r => r.id === requestId);
        if (req) {
            const isSvc = isServiceRequest(req);
            const isPO = isPurchaseRequest(req);
            const isExt = isPO || isSvc;
            const isRequisition = !isExt;
            const isStoreIssueStaff = hasPermission(state.userRole, 'issue_store_stock');
            const isStoreReceiveStaff = hasPermission(state.userRole, 'receive_po_goods');
            const isPurchasingStaff = hasPermission(state.userRole, 'place_purchase_orders');

            // 1. If Requisition is Approved or Partially Issued -> Open Issue Modal for Storekeeper!
            if (isRequisition && (req.status === 'Approved' || req.status === 'Partially Issued') && isStoreIssueStaff) {
                showIssueRequisitionModal(req);
                return;
            }

            // 2a. If Service Order is Ordered -> Open Complete Service / JCC Modal!
            if (isSvc && req.status === 'Ordered' && (req.createdBy === state.userId || hasPermission(state.userRole, 'complete_service_orders'))) {
                showCompleteServiceModal(req);
                return;
            }

            // 2b. If PO is Ordered or Partially Received -> Open Receive Goods Modal for Storekeeper!
            if (isPO && (req.status === 'Ordered' || req.status === 'Partially Received') && isStoreReceiveStaff) {
                showReceiveGoodsModal(req);
                return;
            }

            // 3. If PO or Service Order is Approved -> Open Place Order Modal for Purchasing!
            if (isExt && req.status === 'Approved' && isPurchasingStaff) {
                showOrderPOModal(req);
                return;
            }

            // 4. If request is Pending, Amendment Pending, or Qty Consent Pending (GM/override) -> Go to Approvals section!
            if (((req.status === 'Pending' || req.status === 'Amendment Pending') && canApproveRequest(state.userRole, req)) ||
                (req.status === 'Qty Consent Pending' && isExt && hasPermission(state.userRole, 'override_qty_consent'))) {
                showSection('approvals');
                return;
            }

            // 5. Default -> Open full Request Details Modal!
            showRequestDetailsModal(req);
            return;
        }

        // Fallback navigation if request not found in recent memory cache
        if (hasAnyApprovalPermission(state.userRole)) {
            showSection('approvals');
        } else if (INVENTORY_ACCESS_PERMISSIONS.some(p => hasPermission(state.userRole, p))) {
            showSection('inventory');
        } else {
            showSection('my-requests');
        }
    }
}

/**
 * Reconciles variances between physical System Stock and Computed Stock (Total IN - Total OUT).
 * Works both for pre-existing items with 0 movements (opening baseline) and items that had
 * prior stock before movement tracking began (recording the exact missing variance).
 */
let isReconciling = false;

/**
 * Reconciles variances between physical System Stock and Computed Stock (Total IN - Total OUT)
 * using atomic batched writes and an in-flight guard against double-clicks.
 */
export async function handleBaselineOpeningStock(itemId = null) {
    if (!hasPermission(state.userRole, 'adjust_inventory_stock')) {
        showNotification("You do not have permission to configure inventory baselines.", true);
        return;
    }
    if (isReconciling) return;

    // Ensure the user explicitly loaded a Date Range for Stock Reconciliation
    if (!state.stockMovementsRangeLoaded) {
        showNotification("Please select a Date Range and load Stock Movements first before running Auto-Reconcile.", true);
        return;
    }

    const reconRows = computeStockReconciliation();
    const itemsToProcess = itemId
        ? reconRows.filter(r => r.id === itemId && !r.isMatch)
        : reconRows.filter(r => !r.isMatch);

    if (itemsToProcess.length === 0) {
        showNotification("All inventory items are already 100% balanced!");
        return;
    }

    isReconciling = true;
    showLoadingOverlay();
    try {
        let count = 0;
        const invMap = new Map((state.inventoryItemsCache || []).map(i => [i.id, i]));
        const entries = [];

        for (const r of itemsToProcess) {
            const diff = roundQty(r.difference || 0);
            if (Math.abs(diff) < 0.001) continue;

            const invItem = invMap.get(r.id);
            const unitLabel = invItem?.unit || 'units';
            const isIncoming = diff > 0;
            const adjustQty = Math.abs(diff);

            const reason = r.movementCount === 0
                ? `Initial Baseline Opening Balance (+${adjustQty} ${unitLabel})`
                : (isIncoming
                    ? `Reconciliation Opening Balance Adjustment (+${adjustQty} ${unitLabel})`
                    : `Physical Count Reconciliation Adjustment (-${adjustQty} ${unitLabel})`);

            entries.push(buildMovementEntry({
                itemId: r.id,
                itemName: r.name,
                category: r.category || 'General',
                type: isIncoming ? 'IN' : 'OUT',
                quantity: adjustQty,
                previousStock: r.computedStock,
                newStock: r.systemStock,
                unitPrice: Number(r.price || 0),
                department: 'Store',
                recipient: 'Store Warehouse Reconciliation',
                reason
            }));
            count++;
        }

        // Commit atomically in chunks of <= 400 (Firestore batch limit is 500)
        for (let i = 0; i < entries.length; i += 400) {
            const batch = writeBatch(state.db);
            entries.slice(i, i + 400).forEach(entry => {
                batch.set(doc(collection(state.db, 'stock_movements')), entry);
            });
            await batch.commit();
        }

        showNotification(`Successfully reconciled ${count} item(s)! Ledger is now 100% balanced.`);
        if (typeof renderReconciliationContent === 'function') {
            renderReconciliationContent();
        }
    } catch (err) {
        console.error("Error reconciling stock variance:", err);
        showNotification("Failed to reconcile stock variance.", true);
    } finally {
        isReconciling = false;
        hideLoadingOverlay();
    }
}

// ============================================================================
// Cursor Pagination (Prevents UI Freezing & Excess Reads at Scale)
// ============================================================================

// ============================================================================
// Bounded Date-Range Firestore Loaders (Spark Plan Quota Protection)
// ============================================================================

let isQueryingRange = false;

async function fetchRequestsByDateRange({ fromDate, toDate, docLimit = SPARK_QUERY_LIMITS.MY_REQUESTS_RANGE } = {}) {
    const bounds = validateDateRangeBounds(fromDate, toDate, { maxDays: 366 });
    if (!bounds.valid) {
        showNotification(bounds.error, true);
        return { ok: false, rows: [], capped: false, bounds };
    }
    const canViewAll = canUserViewAllRequests(state.userRole);
    const startTs = Timestamp.fromDate(bounds.startDate);
    const endTs = Timestamp.fromDate(bounds.endDate);
    const constraints = [
        ...(canViewAll ? [] : [where('createdBy', '==', state.userId)]),
        where('createdAt', '>=', startTs),
        where('createdAt', '<=', endTs),
        orderBy('createdAt', 'desc'),
        limit(docLimit)
    ];
    const snap = await getDocs(query(collection(state.db, 'requests'), ...constraints));
    const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const capped = snap.docs.length >= docLimit;
    return { ok: true, rows, capped, bounds };
}

export async function loadMyRequestsByDateRange(fromDate, toDate) {
    if (isQueryingRange) return;
    const boundsCheck = validateDateRangeBounds(fromDate, toDate, { maxDays: 366 });
    if (!boundsCheck.valid) {
        showNotification(boundsCheck.error, true);
        return;
    }
    isQueryingRange = true;
    showLoadingOverlay();
    try {
        const res = await fetchRequestsByDateRange({
            fromDate: boundsCheck.fromDate,
            toDate: boundsCheck.toDate,
            docLimit: SPARK_QUERY_LIMITS.MY_REQUESTS_RANGE
        });
        if (!res.ok) return;
        state.myRequestsRangeCache = res.rows;
        state.myRequestsRangeLoaded = true;
        state.myRequestsRangeFrom = res.bounds.fromDate;
        state.myRequestsRangeTo = res.bounds.toDate;
        state.myRequestsRangeCapped = res.capped;
        state.myRequestsUiPage = 1;
        state.allRequestsCache = rebuildMergedRequestsCache(state);
        renderMyRequests(null, document.getElementById('my-requests-search')?.value || '');
        renderApprovals(state.allRequestsCache);
        renderUnpaidCreditsBanner(state.allRequestsCache);
        updateSidebarBadges();
        showNotification(
            res.capped
                ? `Loaded max ${res.rows.length} requests (${res.bounds.fromDate} to ${res.bounds.toDate}). Narrow dates to see all if needed.`
                : `Loaded ${res.rows.length} request(s) from ${res.bounds.fromDate} to ${res.bounds.toDate}.`
        );
    } catch (err) {
        console.error("Error loading requests for date range:", err);
        showNotification("Failed to load requests for date range.", true);
    } finally {
        isQueryingRange = false;
        hideLoadingOverlay();
    }
}

export async function loadReportsByDateRange(fromDate, toDate) {
    if (isQueryingRange) return;
    const boundsCheck = validateDateRangeBounds(fromDate, toDate, { maxDays: 366 });
    if (!boundsCheck.valid) {
        showNotification(boundsCheck.error, true);
        return;
    }
    isQueryingRange = true;
    showLoadingOverlay();
    try {
        const res = await fetchRequestsByDateRange({
            fromDate: boundsCheck.fromDate,
            toDate: boundsCheck.toDate,
            docLimit: SPARK_QUERY_LIMITS.REPORTS_RANGE
        });
        if (!res.ok) return;
        state.reportsRangeCache = res.rows;
        state.reportsRangeLoaded = true;
        state.reportsRangeFrom = res.bounds.fromDate;
        state.reportsRangeTo = res.bounds.toDate;
        state.reportsRangeCapped = res.capped;
        state.reportsUiPage = 1;
        state.allRequestsCache = rebuildMergedRequestsCache(state);
        populateReportFilters(state.allUsersCache, state.reportsRangeCache);
        applyReportFilters();
        renderUnpaidCreditsBanner(state.allRequestsCache);
        showNotification(
            res.capped
                ? `Loaded max ${res.rows.length} records (${res.bounds.fromDate} to ${res.bounds.toDate}). Narrow date range for exact totals.`
                : `Loaded ${res.rows.length} record(s) for report (${res.bounds.fromDate} to ${res.bounds.toDate}).`
        );
    } catch (err) {
        console.error("Error loading report date range:", err);
        showNotification("Failed to load report records for selected dates.", true);
    } finally {
        isQueryingRange = false;
        hideLoadingOverlay();
    }
}

export async function loadDashboardByDateRange(fromDate, toDate) {
    if (!canUserViewAllRequests(state.userRole)) return;
    const boundsCheck = validateDateRangeBounds(fromDate, toDate, { maxDays: 366 });
    if (!boundsCheck.valid) {
        showNotification(boundsCheck.error, true);
        return;
    }
    if (isQueryingRange) return;
    isQueryingRange = true;
    showLoadingOverlay();
    try {
        const res = await fetchRequestsByDateRange({
            fromDate: boundsCheck.fromDate,
            toDate: boundsCheck.toDate,
            docLimit: SPARK_QUERY_LIMITS.DASHBOARD_RANGE
        });
        if (!res.ok) return;
        state.dashboardRangeCache = res.rows;
        state.dashboardRangeLoaded = true;
        state.dashboardRangeFrom = res.bounds.fromDate;
        state.dashboardRangeTo = res.bounds.toDate;
        state.dashboardRangeCapped = res.capped;
        state.dashboardPeriod = 'range';
        state.allRequestsCache = rebuildMergedRequestsCache(state);
        renderDashboard(state.allRequestsCache);
        renderUnpaidCreditsBanner(state.allRequestsCache);
        updateStats(state.allRequestsCache, state.inventoryItemsCache);
        renderDashboardCharts(state.allRequestsCache);
        renderBudgets(state.budgetsCache, state.allRequestsCache);
        showNotification(`Dashboard loaded ${res.rows.length} record(s) for ${res.bounds.fromDate} to ${res.bounds.toDate}.`);
    } catch (err) {
        console.error("Error loading dashboard range:", err);
        showNotification("Failed to load dashboard date range.", true);
    } finally {
        isQueryingRange = false;
        hideLoadingOverlay();
    }
}

export async function loadStockMovementsByDateRange(fromDate, toDate, { targetView = 'log' } = {}) {
    const boundsCheck = validateDateRangeBounds(fromDate, toDate, { maxDays: 366 });
    if (!boundsCheck.valid) {
        showNotification(boundsCheck.error, true);
        return;
    }
    if (isQueryingRange) return;
    isQueryingRange = true;
    showLoadingOverlay();
    try {
        const q = query(
            collection(state.db, 'stock_movements'),
            where('timestamp', '>=', Timestamp.fromDate(boundsCheck.startDate)),
            where('timestamp', '<=', Timestamp.fromDate(boundsCheck.endDate)),
            orderBy('timestamp', 'desc'),
            limit(SPARK_QUERY_LIMITS.MOVEMENTS_RANGE)
        );
        const snap = await getDocs(q);
        const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        state.stockMovementsCache = rows;
        state.stockMovementsRangeLoaded = true;
        state.stockMovementsRangeFrom = boundsCheck.fromDate;
        state.stockMovementsRangeTo = boundsCheck.toDate;
        state.stockMovementsRangeCapped = snap.docs.length >= SPARK_QUERY_LIMITS.MOVEMENTS_RANGE;
        state.stockMovementsHasMore = false;
        state.stockMovementsUiPage = 1;
        state.reconUiPage = 1;
        if (targetView === 'recon' || document.getElementById('reconciliation-table-container')) {
            renderReconciliationContent();
        }
        renderStockMovements(state.stockMovementsCache);
        showNotification(`Loaded ${rows.length} stock movement(s) for ${boundsCheck.fromDate} to ${boundsCheck.toDate}.`);
    } catch (err) {
        console.error("Error loading stock movements range:", err);
        showNotification("Failed to load stock movements for date range.", true);
    } finally {
        isQueryingRange = false;
        hideLoadingOverlay();
    }
}

export async function loadMoreRequests() {
    showNotification("Select a Date Range in Requests / Reports to load records.", false);
}

export async function loadMoreStockMovements() {
    showNotification("Select a Date Range in Stock Log or Reconciliation to load movements.", false);
}

// ============================================================================
// Database Backup, Client-Side AES-256 Encryption & Cloudinary Off-Site Sync
// ============================================================================

function triggerBrowserJsonDownload(obj, filename) {
    const jsonString = JSON.stringify(obj, null, 2);
    const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
    saveBlobFile(blob, filename, 'application/json;charset=utf-8');
    return jsonString.length;
}

async function fetchEntireCollectionPaginated(colName) {
    const colRef = collection(state.db, colName);
    const docs = [];
    let lastDocSnap = null;
    try {
        while (true) {
            const q = lastDocSnap
                ? query(colRef, orderBy(documentId()), startAfter(lastDocSnap), limit(500))
                : query(colRef, orderBy(documentId()), limit(500));
            const snap = await getDocs(q);
            snap.docs.forEach(d => {
                docs.push({
                    id: d.id,
                    data: serializeFirestoreValue(d.data())
                });
            });
            if (snap.docs.length < 500) break;
            lastDocSnap = snap.docs[snap.docs.length - 1];
        }
    } catch (err) {
        const msg = err?.message || 'Permission or query error';
        throw new Error(`Backup read failed on "${colName}": ${msg}`);
    }
    return docs;
}

async function collectCompleteBackupDataset() {
    const collections = {};
    const counts = {};
    let totalDocs = 0;

    for (const colName of BACKUP_COLLECTIONS) {
        const docs = await fetchEntireCollectionPaginated(colName);
        collections[colName] = docs;
        counts[colName] = docs.length;
        totalDocs += docs.length;
    }

    const cfg = getHotelSettings();
    return {
        format: BACKUP_PLAIN_FORMAT,
        version: 1,
        exportedAt: new Date().toISOString(),
        exportedBy: state.auth?.currentUser?.email || state.userId || 'Admin',
        projectId: firebaseConfig.projectId,
        hotelName: cfg.hotelName,
        counts,
        totalDocs,
        collections
    };
}

async function recordBackupAuditLog({ provider, encrypted, bytes, totalDocs, counts, checksumSha256 = '', secureUrl = '', publicId = '' }) {
    const nowIso = new Date().toISOString();
    const userEmail = state.auth?.currentUser?.email || 'Admin';

    try {
        await setDoc(doc(state.db, 'backups', 'config'), {
            lastBackupAt: serverTimestamp(),
            lastBackupAtIso: nowIso,
            lastBackupBy: userEmail,
            lastBackupProvider: provider,
            lastBackupEncrypted: Boolean(encrypted)
        }, { merge: true });

        await addDoc(collection(state.db, 'backups'), {
            type: 'log',
            provider,
            encrypted: Boolean(encrypted),
            bytes: Number(bytes || 0),
            totalDocs: Number(totalDocs || 0),
            counts: counts || {},
            checksumSha256,
            secureUrl,
            publicId,
            createdAt: serverTimestamp(),
            createdAtIso: nowIso,
            createdBy: state.userId,
            createdByEmail: userEmail
        });
    } catch (err) {
        console.warn("Could not write backup audit log:", err);
        throw new Error(`Backup created, but saving backup history to "backups" failed: ${err?.message || err}`);
    }
}

export async function handleSaveBackupConfig(e) {
    if (e) e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_backups')) {
        showNotification("You do not have permission to manage backup settings.", true);
        return;
    }

    const cloudinaryCloudName = (document.getElementById('backup-cloud-name')?.value || '').trim();
    const cloudinaryUploadPreset = (document.getElementById('backup-upload-preset')?.value || '').trim();
    const cloudinaryFolder = (document.getElementById('backup-cloud-folder')?.value || 'hotel-po-backups').trim() || 'hotel-po-backups';
    const backupReminderDays = Math.max(1, Math.min(90, parseInt(document.getElementById('backup-reminder-days')?.value || '7', 10) || 7));

    showLoadingOverlay();
    try {
        // Note: Encryption passphrase is NEVER stored in Firestore or Cloudinary.
        await setDoc(doc(state.db, 'backups', 'config'), {
            cloudinaryCloudName,
            cloudinaryUploadPreset,
            cloudinaryFolder,
            backupReminderDays,
            updatedAt: serverTimestamp(),
            updatedBy: state.userId
        }, { merge: true });
        renderBackupSectionUI();
        updateAdminBackupReminder();
        showNotification("Backup & Cloudinary configuration saved cleanly (no secrets stored).");
    } catch (err) {
        console.error("Error saving backup config:", err);
        showNotification("Failed to save backup configuration.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export async function handleDownloadBackup({ encrypted = true } = {}) {
    if (!hasPermission(state.userRole, 'manage_backups')) {
        showNotification("You do not have permission to export database backups.", true);
        return;
    }

    const passphraseInput = document.getElementById('backup-passphrase');
    const passphrase = passphraseInput?.value || '';
    if (encrypted && passphrase.length < 6) {
        showNotification("Enter an encryption passphrase (at least 6 characters) before creating an encrypted backup.", true);
        if (passphraseInput) passphraseInput.focus();
        return;
    }

    showLoadingOverlay();
    try {
        const dataset = await collectCompleteBackupDataset();
        const dateTag = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const safeHotel = (dataset.hotelName || 'Hotel').replace(/[^a-z0-9]+/gi, '_');

        let bytes = 0;
        let checksumSha256 = '';
        if (encrypted) {
            const envelope = await encryptBackupPayload(dataset, passphrase, { hotelName: dataset.hotelName });
            checksumSha256 = envelope.checksumSha256 || '';
            bytes = triggerBrowserJsonDownload(envelope, `${safeHotel}_Encrypted_Backup_${dateTag}.json`);
        } else {
            const plaintext = JSON.stringify(dataset, null, 2);
            checksumSha256 = await sha256Hex(plaintext);
            bytes = triggerBrowserJsonDownload(dataset, `${safeHotel}_Plain_Backup_${dateTag}.json`);
        }

        await recordBackupAuditLog({
            provider: 'local',
            encrypted,
            bytes,
            totalDocs: dataset.totalDocs,
            counts: dataset.counts,
            checksumSha256
        });

        showNotification(`${encrypted ? 'Encrypted' : 'Plain JSON'} backup downloaded (${dataset.totalDocs} records across ${BACKUP_COLLECTIONS.length} collections).`);
    } catch (err) {
        console.error("Error exporting backup:", err);
        showNotification(err?.message || "Failed to generate backup.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export async function handleUploadCloudinaryBackup() {
    if (!hasPermission(state.userRole, 'manage_backups')) {
        showNotification("You do not have permission to upload backups to Cloudinary.", true);
        return;
    }

    const cloudName = (document.getElementById('backup-cloud-name')?.value || '').trim();
    const uploadPreset = (document.getElementById('backup-upload-preset')?.value || '').trim();
    const folder = (document.getElementById('backup-cloud-folder')?.value || 'hotel-po-backups').trim() || 'hotel-po-backups';
    const reminderDays = Math.max(1, Math.min(90, parseInt(document.getElementById('backup-reminder-days')?.value || '7', 10) || 7));
    const passphraseInput = document.getElementById('backup-passphrase');
    const passphrase = passphraseInput?.value || '';

    if (!cloudName || !uploadPreset) {
        showNotification("Enter your Cloudinary Cloud Name and Unsigned Upload Preset first.", true);
        return;
    }
    if (passphrase.length < 6) {
        showNotification("Passphrase required (min 6 chars): Cloudinary URLs require client-side AES-256 encryption to keep sensitive hotel data private.", true);
        if (passphraseInput) passphraseInput.focus();
        return;
    }

    showLoadingOverlay();
    try {
        // Persist non-secret Cloudinary settings for future backups
        await setDoc(doc(state.db, 'backups', 'config'), {
            cloudinaryCloudName: cloudName,
            cloudinaryUploadPreset: uploadPreset,
            cloudinaryFolder: folder,
            backupReminderDays: reminderDays
        }, { merge: true });

        const dataset = await collectCompleteBackupDataset();
        const envelope = await encryptBackupPayload(dataset, passphrase, { hotelName: dataset.hotelName });
        const dateTag = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const safeHotel = (dataset.hotelName || 'Hotel').replace(/[^a-z0-9]+/gi, '_');

        const cloudRes = await uploadEncryptedBackupToCloudinary({
            cloudName,
            uploadPreset,
            folder,
            encryptedEnvelope: envelope,
            filename: `${safeHotel}_AES256_${dateTag}.json`
        });

        await recordBackupAuditLog({
            provider: 'cloudinary',
            encrypted: true,
            bytes: cloudRes.bytes,
            totalDocs: dataset.totalDocs,
            counts: dataset.counts,
            checksumSha256: envelope.checksumSha256 || '',
            secureUrl: cloudRes.secureUrl,
            publicId: cloudRes.publicId
        });

        showNotification(`AES-256 encrypted backup uploaded to Cloudinary (${dataset.totalDocs} records)!`);
    } catch (err) {
        console.error("Cloudinary backup upload failed:", err);
        showNotification(err?.message || "Cloudinary upload failed. Verify Cloud Name and Unsigned Raw Preset.", true);
    } finally {
        hideLoadingOverlay();
    }
}

async function inspectParsedBackupJson(rawText, sourceLabel) {
    let parsed;
    try {
        parsed = JSON.parse(rawText);
    } catch (_) {
        throw new Error('Selected file is not valid JSON.');
    }

    let plainDataset = parsed;
    let wasEncrypted = false;
    if (isEncryptedBackupEnvelope(parsed)) {
        wasEncrypted = true;
        const passInput = document.getElementById('restore-passphrase');
        const pass = passInput?.value || '';
        if (!pass) {
            if (passInput) passInput.focus();
            throw new Error('This backup is AES-256 encrypted. Enter its decryption passphrase in Step 2 and click Inspect again.');
        }
        plainDataset = await decryptBackupPayload(parsed, pass);
    }

    const summary = validateBackupDataset(plainDataset);
    state.pendingRestoreData = {
        dataset: plainDataset,
        summary,
        wasEncrypted,
        sourceLabel
    };
    renderRestorePreview();
}

export async function handleInspectLocalBackupFile() {
    if (!hasPermission(state.userRole, 'manage_backups')) {
        showNotification("You do not have permission to restore backups.", true);
        return;
    }

    const fileInput = document.getElementById('restore-file-input');
    const file = fileInput?.files?.[0];
    if (!file) {
        showNotification("Please select a backup .json file first.", true);
        return;
    }

    showLoadingOverlay();
    try {
        const text = await file.text();
        await inspectParsedBackupJson(text, file.name);
        showNotification("Backup verified and preview loaded below.");
    } catch (err) {
        console.error("Backup inspect failed:", err);
        showNotification(err?.message || "Failed to inspect backup file.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export async function handleLoadCloudinaryBackup(secureUrl) {
    if (!hasPermission(state.userRole, 'manage_backups')) {
        showNotification("You do not have permission to load cloud backups.", true);
        return;
    }
    if (!secureUrl) return;

    showLoadingOverlay();
    try {
        const res = await fetch(secureUrl);
        if (!res.ok) throw new Error(`Could not fetch backup from Cloudinary (HTTP ${res.status}).`);
        const text = await res.text();
        await inspectParsedBackupJson(text, 'Cloudinary Encrypted Snapshot');
        showNotification("Cloudinary backup decrypted and verified! Review below before restoring.");
    } catch (err) {
        console.error("Error loading Cloudinary backup:", err);
        showNotification(err?.message || "Failed to load Cloudinary backup.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export function handleCancelRestore() {
    state.pendingRestoreData = null;
    renderRestorePreview();
}

export function handleExecuteRestore() {
    if (!hasPermission(state.userRole, 'manage_backups')) {
        showNotification("You do not have permission to execute database restores.", true);
        return;
    }
    const pending = state.pendingRestoreData;
    if (!pending || !pending.dataset?.collections) {
        showNotification("Load and inspect a backup first.", true);
        return;
    }

    const selectedCols = Array.from(document.querySelectorAll('.restore-collection-cb:checked')).map(cb => cb.value);
    if (selectedCols.length === 0) {
        showNotification("Select at least one collection to restore.", true);
        return;
    }

    showConfirmModal(
        `Restore ${selectedCols.join(', ')} from "${pending.sourceLabel}"? Existing records with matching IDs will be merged (immutable audit logs already present stay untouched).`,
        async () => {
            showLoadingOverlay();
            try {
                let restoredCount = 0;
                let skippedImmutableCount = 0;

                for (const colName of selectedCols) {
                    const docs = pending.dataset.collections[colName] || [];
                    if (docs.length === 0) continue;

                    let existingMovementIds = null;
                    if (colName === 'stock_movements') {
                        const existingDocs = await fetchEntireCollectionPaginated('stock_movements');
                        existingMovementIds = new Set(existingDocs.map(d => d.id));
                    }

                    const writes = [];
                    for (const entry of docs) {
                        if (colName === 'settings' && entry.id === 'backup') continue;
                        if (colName === 'stock_movements') {
                            if (existingMovementIds.has(entry.id)) {
                                skippedImmutableCount++;
                                continue;
                            }
                            const d = entry.data || {};
                            if (!['IN', 'OUT'].includes(d.type) || typeof d.quantity !== 'number' || d.quantity < 0) {
                                skippedImmutableCount++;
                                continue;
                            }
                        }
                        writes.push({
                            ref: doc(state.db, colName, entry.id),
                            data: deserializeFirestoreValue(entry.data, Timestamp)
                        });
                    }

                    for (let i = 0; i < writes.length; i += 350) {
                        const batch = writeBatch(state.db);
                        writes.slice(i, i + 350).forEach(w => {
                            if (colName === 'stock_movements') {
                                batch.set(w.ref, w.data);
                            } else {
                                batch.set(w.ref, w.data, { merge: true });
                            }
                        });
                        await batch.commit();
                        restoredCount += writes.slice(i, i + 350).length;
                    }
                }

                state.pendingRestoreData = null;
                renderRestorePreview();
                const passEl = document.getElementById('restore-passphrase');
                if (passEl) passEl.value = '';

                const skipNote = skippedImmutableCount > 0 ? ` (${skippedImmutableCount} existing/immutable audit entries skipped)` : '';
                showNotification(`Restore complete: ${restoredCount} document(s) restored across ${selectedCols.length} collection(s)${skipNote}.`);
            } catch (err) {
                console.error("Database restore failed:", err);
                showNotification(err?.message || "Restore failed. Check console for details.", true);
            } finally {
                hideLoadingOverlay();
            }
        }
    );
}

// ============================================================================
// Vendor Master CRUD Actions
// ============================================================================

export async function handleSaveVendor(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_vendors')) {
        showNotification("You don't have permission to manage vendors.", true);
        return;
    }

    const vendorId = (document.getElementById('vendor-id')?.value || '').trim();
    const name = (document.getElementById('vendor-name')?.value || '').trim();
    const tinNumber = (document.getElementById('vendor-tin')?.value || '').trim();
    const category = (document.getElementById('vendor-category')?.value || 'General / Multi-Category').trim();
    const contactPerson = (document.getElementById('vendor-contact')?.value || '').trim();
    const phone = (document.getElementById('vendor-phone')?.value || '').trim();
    const email = (document.getElementById('vendor-email')?.value || '').trim();
    const paymentTerms = normalizePaymentTerm(document.getElementById('vendor-terms')?.value);
    const status = (document.getElementById('vendor-status')?.value || 'Active').trim();
    const notes = (document.getElementById('vendor-notes')?.value || '').trim();

    if (!name) {
        showNotification("Vendor / Company Name is required.", true);
        return;
    }

    const payload = {
        name, tinNumber, category, contactPerson, phone, email, paymentTerms, status, notes,
        updatedAt: serverTimestamp(),
        updatedBy: state.userId || 'staff'
    };

    showLoadingOverlay();
    try {
        if (vendorId) {
            await setDoc(doc(state.db, 'vendors', vendorId), payload, { merge: true });
            showNotification(`Vendor "${name}" updated.`);
        } else {
            await addDoc(collection(state.db, 'vendors'), {
                ...payload,
                orderCount: 0,
                createdAt: serverTimestamp(),
                createdBy: state.userId || 'staff'
            });
            showNotification(`Vendor "${name}" registered.`);
        }
        hideVendorModal();
    } catch (err) {
        console.error("Error saving vendor:", err);
        showNotification("Failed to save vendor record.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export function handleEditVendor(vendorId) {
    if (!hasPermission(state.userRole, 'manage_vendors')) {
        showNotification("You don't have permission to edit vendors.", true);
        return;
    }
    const vendor = (state.vendorsCache || []).find(v => v.id === vendorId);
    if (!vendor) {
        showNotification("Vendor record not found.", true);
        return;
    }
    showVendorModal(vendor);
}

export function handleDeleteVendor(vendorId) {
    if (normalizeRole(state.userRole) !== 'System Administrator' && normalizeRole(state.userRole) !== 'General Manager') {
        showNotification("Only General Managers or Administrators can delete vendors (set status to Inactive instead).", true);
        return;
    }
    const vendor = (state.vendorsCache || []).find(v => v.id === vendorId);
    const label = vendor?.name || vendorId;
    showConfirmModal(`Delete vendor "${label}"? Historical POs keep their saved supplier names.`, async () => {
        showLoadingOverlay();
        try {
            await deleteDoc(doc(state.db, 'vendors', vendorId));
            writeAuditLog({ action: 'VENDOR_DELETED', entityType: 'vendor', entityId: vendorId, summary: `Deleted vendor "${label}"` });
            showNotification(`Vendor "${label}" deleted.`);
        } catch (err) {
            console.error("Error deleting vendor:", err);
            showNotification("Failed to delete vendor.", true);
        } finally {
            hideLoadingOverlay();
        }
    });
}

// ============================================================================
// Physical Stocktake Count Sheet PDF & Atomic Variance Posting
// ============================================================================

export function downloadStocktakeSheetPdf() {
    if (!hasPermission(state.userRole, 'adjust_inventory_stock') && !hasPermission(state.userRole, 'view_audit_logs')) {
        showNotification("You don't have permission to print stocktake count sheets.", true);
        return;
    }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) {
        showNotification("PDF generation libraries not loaded. Please refresh the page.", true);
        return;
    }

    const catFilter = document.getElementById('stocktake-category-filter')?.value || '';
    const isBlind = !!document.getElementById('stocktake-blind-pdf')?.checked;
    let items = [...(state.inventoryItemsCache || [])];
    if (catFilter) items = items.filter(i => (i.category || 'Other') === catFilter);

    if (items.length === 0) {
        showNotification("No items match the selected category filter.", true);
        return;
    }

    try {
        const cfg = getHotelSettings();
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const pageWidth = pdf.internal.pageSize.getWidth();

        pdf.setFillColor(76, 29, 149);
        pdf.rect(0, 0, pageWidth, 26, 'F');
        pdf.setFontSize(15);
        pdf.setTextColor(255, 255, 255);
        pdf.text(`${cfg.hotelName} — PHYSICAL INVENTORY COUNT SHEET`, margin, 12);
        pdf.setFontSize(9);
        pdf.text(`Category: ${catFilter || 'All Categories'}  |  Mode: ${isBlind ? 'Blind Count (System Qty Hidden)' : 'Open Verification'}  |  Printed: ${new Date().toLocaleString()}`, margin, 20);

        const head = isBlind
            ? [['#', 'Item Name', 'Category', 'Unit', 'Physical Count', 'Remarks']]
            : [['#', 'Item Name', 'Category', 'Unit', 'System Qty', 'Physical Count', 'Variance']];

        const body = items.map((it, idx) => isBlind
            ? [idx + 1, it.name || '', it.category || 'General', it.unit || 'Each', '', '']
            : [idx + 1, it.name || '', it.category || 'General', it.unit || 'Each', roundQty(it.stock || 0), '', '']
        );

        pdf.autoTable({
            head,
            body,
            startY: 32,
            headStyles: { fillColor: [91, 33, 182], fontSize: 8 },
            styles: { fontSize: 8, minCellHeight: 7.5 },
            columnStyles: isBlind
                ? { 0: { halign: 'center', cellWidth: 9 }, 4: { cellWidth: 28 }, 5: { cellWidth: 42 } }
                : { 0: { halign: 'center', cellWidth: 9 }, 4: { halign: 'center', cellWidth: 22 }, 5: { cellWidth: 26 }, 6: { cellWidth: 22 } },
            margin: { left: margin, right: margin },
            didDrawPage: (data) => {
                pdf.setFontSize(8);
                pdf.setTextColor(140);
                pdf.text(`${cfg.footerNote} — Count Sheet Page ${data.pageNumber}`, pageWidth / 2, pdf.internal.pageSize.getHeight() - 8, { align: 'center' });
            }
        });

        const sigY = Math.min(pdf.lastAutoTable.finalY + 22, pdf.internal.pageSize.getHeight() - 20);
        const colW = (pageWidth - margin * 2) / 3;
        pdf.setDrawColor(160);
        pdf.setFontSize(8.5);
        pdf.setTextColor(80);
        ['Counted By (Storekeeper)', 'Witnessed By (Finance / Cost Control)', 'Approved By (GM)'].forEach((lbl, idx) => {
            const x1 = margin + idx * colW + 3;
            const x2 = margin + (idx + 1) * colW - 3;
            pdf.line(x1, sigY, x2, sigY);
            pdf.text(lbl, (x1 + x2) / 2, sigY + 5, { align: 'center' });
        });

        saveJsPdfDocument(pdf, `Stocktake_Sheet_${(catFilter || 'All').replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.pdf`);
        showNotification("Physical Stocktake Count Sheet PDF downloaded!");
    } catch (err) {
        console.error('Stocktake PDF error:', err);
        showNotification("Could not generate count sheet PDF.", true);
    }
}

let isPostingStocktake = false;

export async function handlePostStocktakeAdjustments() {
    if (!hasPermission(state.userRole, 'adjust_inventory_stock')) {
        showNotification("You don't have permission to post stocktake adjustments.", true);
        return;
    }
    if (isPostingStocktake) return;

    const entries = Object.entries(state.stocktakeDraftCounts || {})
        .filter(([, v]) => v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0)
        .map(([id, v]) => ({ id, counted: roundQty(Number(v)) }));

    if (entries.length === 0) {
        showNotification("Enter physical counted quantities for at least one item first.", true);
        return;
    }

    const invMap = new Map((state.inventoryItemsCache || []).map(i => [i.id, i]));
    const changedPreview = entries.filter(e => {
        const cur = invMap.get(e.id);
        return cur && Math.abs(e.counted - Number(cur.stock || 0)) >= 0.001;
    });

    if (changedPreview.length === 0) {
        showNotification("All entered physical counts already match system stock — no adjustments needed.");
        return;
    }

    showConfirmModal(
        `Post physical stocktake adjustments for ${changedPreview.length} item(s) with variances? Inventory stock and the immutable Stock Movement audit ledger will update atomically.`,
        async () => {
            isPostingStocktake = true;
            showLoadingOverlay();
            try {
                let postedCount = 0;
                for (let i = 0; i < changedPreview.length; i += 120) {
                    const chunk = changedPreview.slice(i, i + 120);
                    const chunkAdjusted = await runTransaction(state.db, async (tx) => {
                        const refs = chunk.map(c => doc(state.db, 'inventory', c.id));
                        const snaps = [];
                        for (const ref of refs) {
                            snaps.push(await tx.get(ref));
                        }

                        let countInChunk = 0;
                        snaps.forEach((snap, idx) => {
                            if (!snap.exists()) return;
                            const liveData = snap.data();
                            const prevStock = Number(liveData.stock || 0);
                            const counted = chunk[idx].counted;
                            const diff = roundQty(counted - prevStock);
                            if (Math.abs(diff) < 0.001) return;

                            const unit = liveData.unit || 'units';
                            const isGain = diff > 0;
                            const qty = Math.abs(diff);

                            tx.set(refs[idx], {
                                stock: counted,
                                lastStocktakeAt: serverTimestamp(),
                                updatedAt: serverTimestamp()
                            }, { merge: true });

                            tx.set(doc(collection(state.db, 'stock_movements')), buildMovementEntry({
                                itemId: snap.id,
                                itemName: liveData.name || 'Item',
                                category: liveData.category || 'General',
                                type: isGain ? 'IN' : 'OUT',
                                quantity: qty,
                                previousStock: prevStock,
                                newStock: counted,
                                unitPrice: Number(liveData.price || 0),
                                department: 'Store',
                                recipient: isGain ? 'Physical Stocktake Count (+Gain)' : 'Physical Stocktake Count (-Variance)',
                                reason: `Physical Stocktake Count Adjustment (${isGain ? '+' : '-'}${qty} ${unit})`
                            }));
                            countInChunk++;
                        });
                        return countInChunk;
                    });
                    postedCount += chunkAdjusted;
                }

                state.stocktakeDraftCounts = {};
                hideStocktakeModal();
                showNotification(`Posted ${postedCount} stocktake variance adjustment(s) cleanly!`);
            } catch (err) {
                console.error("Stocktake post failed:", err);
                showNotification("Failed to post stocktake adjustments.", true);
            } finally {
                isPostingStocktake = false;
                hideLoadingOverlay();
            }
        }
    );
}

// ============================================================================
// Service Categories & Service Catalog CRUD (Flow C — v3.20.0)
// ============================================================================

export async function handleAddServiceCategory(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_services')) {
        showNotification("You don't have permission to manage service categories.", true);
        return;
    }
    const input = document.getElementById('new-service-category-name');
    const name = (input?.value || '').trim();
    if (!name) return;
    const current = getActiveServiceCategories();
    if (current.some(c => c.toLowerCase() === name.toLowerCase())) {
        showNotification(`Category "${name}" already exists.`, true);
        return;
    }
    showLoadingOverlay();
    try {
        const next = [...current, name];
        await setDoc(doc(state.db, 'settings', 'service_categories'), {
            categories: next,
            updatedAt: serverTimestamp(),
            updatedBy: state.userId || ''
        }, { merge: true });
        if (input) input.value = '';
        showNotification(`Added service category "${name}"!`);
    } catch (err) {
        console.error('Add service category error:', err);
        showNotification("Failed to add service category.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export function showRenameServiceCategoryModal(oldName) {
    if (!hasPermission(state.userRole, 'manage_services')) {
        showNotification("You don't have permission to rename service categories.", true);
        return;
    }
    const modal = document.getElementById('service-item-modal');
    if (!modal || !oldName) return;
    const esc = String(oldName).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    modal.innerHTML = `
        <div class="bg-white dark:bg-gray-800 rounded-xl shadow-2xl w-full max-w-md mx-4 overflow-hidden">
            <div class="p-4 bg-indigo-700 text-white flex justify-between items-center">
                <h3 class="text-base font-bold"><i class="fas fa-edit mr-2"></i>Rename Service Category</h3>
                <button type="button" id="close-rename-svc-cat-btn" class="text-white/80 hover:text-white"><i class="fas fa-times"></i></button>
            </div>
            <form id="rename-service-category-form" class="p-5 space-y-3 text-xs">
                <input type="hidden" id="rename-svc-cat-old" value="${esc}">
                <div>
                    <label for="rename-svc-cat-new" class="block font-semibold text-gray-700 dark:text-gray-300 mb-1">New Category Name *</label>
                    <input type="text" id="rename-svc-cat-new" maxlength="80" required value="${esc}" class="w-full p-2.5 border border-gray-300 dark:border-gray-600 rounded bg-white dark:bg-gray-700 text-gray-800 dark:text-gray-100">
                    <p class="text-[11px] text-gray-400 mt-1">Updates all catalog items currently using this category.</p>
                </div>
                <div class="flex justify-end gap-2 pt-2">
                    <button type="button" id="cancel-rename-svc-cat-btn" class="px-4 py-2 border border-gray-300 dark:border-gray-600 rounded text-gray-700 dark:text-gray-300">Cancel</button>
                    <button type="submit" class="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded font-bold">Rename</button>
                </div>
            </form>
        </div>
    `;
    modal.classList.remove('hidden', 'opacity-0', 'invisible');
    document.getElementById('close-rename-svc-cat-btn')?.addEventListener('click', hideServiceItemModal);
    document.getElementById('cancel-rename-svc-cat-btn')?.addEventListener('click', hideServiceItemModal);
    document.getElementById('rename-svc-cat-new')?.focus();
}

export async function handleRenameServiceCategorySubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_services')) {
        showNotification("You don't have permission to rename service categories.", true);
        return;
    }
    const oldName = (document.getElementById('rename-svc-cat-old')?.value || '').trim();
    const newName = (document.getElementById('rename-svc-cat-new')?.value || '').trim();
    if (!oldName || !newName || oldName === newName) {
        hideServiceItemModal();
        return;
    }
    const current = getActiveServiceCategories();
    if (current.some(c => c !== oldName && c.toLowerCase() === newName.toLowerCase())) {
        showNotification(`Category "${newName}" already exists.`, true);
        return;
    }
    showLoadingOverlay();
    try {
        const next = current.map(c => c === oldName ? newName : c);
        const batch = writeBatch(state.db);
        batch.set(doc(state.db, 'settings', 'service_categories'), {
            categories: next,
            updatedAt: serverTimestamp(),
            updatedBy: state.userId || ''
        }, { merge: true });
        (state.serviceCatalogCache || []).filter(it => it.category === oldName).forEach(it => {
            batch.update(doc(state.db, 'service_catalog', it.id), { category: newName, updatedAt: serverTimestamp() });
        });
        await batch.commit();
        hideServiceItemModal();
        showNotification(`Renamed "${oldName}" to "${newName}"!`);
    } catch (err) {
        console.error('Rename service category error:', err);
        showNotification("Failed to rename service category.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export function handleDeleteServiceCategory(catName) {
    if (!hasPermission(state.userRole, 'manage_services')) {
        showNotification("You don't have permission to delete service categories.", true);
        return;
    }
    const current = getActiveServiceCategories();
    if (current.length <= 1) {
        showNotification("At least one service category must remain.", true);
        return;
    }
    const usedCount = (state.serviceCatalogCache || []).filter(it => it.category === catName).length;
    showConfirmModal(
        'Delete Service Category',
        `Delete "${catName}"?${usedCount > 0 ? ` (${usedCount} catalog item(s) still reference it; they will remain visible under All Categories until edited.)` : ''}`,
        async () => {
            showLoadingOverlay();
            try {
                const next = current.filter(c => c !== catName);
                await setDoc(doc(state.db, 'settings', 'service_categories'), {
                    categories: next,
                    updatedAt: serverTimestamp(),
                    updatedBy: state.userId || ''
                }, { merge: true });
                writeAuditLog({ action: 'SERVICE_CAT_DELETED', entityType: 'settings', entityId: 'service_categories', summary: `Deleted service category "${catName}"` });
                showNotification(`Deleted category "${catName}".`);
            } catch (err) {
                console.error('Delete service category error:', err);
                showNotification("Failed to delete service category.", true);
            } finally {
                hideLoadingOverlay();
            }
        }
    );
}

export async function handleSaveServiceItem(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'manage_services')) {
        showNotification("You don't have permission to manage service catalog items.", true);
        return;
    }
    const itemId = (document.getElementById('svc-cat-item-id')?.value || '').trim();
    const name = (document.getElementById('svc-cat-item-name')?.value || '').trim();
    const category = (document.getElementById('svc-cat-item-category')?.value || SERVICE_CATEGORIES[0]).trim();
    const serviceType = (document.getElementById('svc-cat-item-type')?.value || 'Repair / Breakdown').trim();
    const assetReference = (document.getElementById('svc-cat-item-asset')?.value || '').trim();
    const billingCycle = (document.getElementById('svc-cat-item-cycle')?.value || 'One-Time').trim();
    const vendorSel = document.getElementById('svc-cat-item-vendor-select');
    const vendorId = (vendorSel?.value || '').trim();
    const vendorName = (document.getElementById('svc-cat-item-vendor-name')?.value || '').trim();
    const defaultCost = Math.max(0, roundQty(parseFloat(document.getElementById('svc-cat-item-cost')?.value) || 0, 2));
    const paymentTerms = normalizePaymentTerm(document.getElementById('svc-cat-item-terms')?.value);
    const nextServiceDue = (document.getElementById('svc-cat-item-next-due')?.value || '').trim();
    const currentMileage = (document.getElementById('svc-cat-item-mileage')?.value || '').trim();
    const inclusions = (document.getElementById('svc-cat-item-inclusions')?.value || '').trim();
    const status = document.getElementById('svc-cat-item-status')?.value === 'Inactive' ? 'Inactive' : 'Active';

    if (!name || !category) {
        showNotification("Service item name and category are required.", true);
        return;
    }
    showLoadingOverlay();
    try {
        const payload = {
            name, category, serviceType, assetReference, billingCycle,
            vendorId, vendorName, defaultCost, paymentTerms,
            nextServiceDue, currentMileage, inclusions, status,
            updatedAt: serverTimestamp(),
            updatedBy: state.userId || ''
        };
        if (itemId) {
            await setDoc(doc(state.db, 'service_catalog', itemId), payload, { merge: true });
            showNotification(`Updated "${name}"!`);
        } else {
            await addDoc(collection(state.db, 'service_catalog'), { ...payload, createdAt: serverTimestamp() });
            showNotification(`Added "${name}" to Service Catalog!`);
        }
        hideServiceItemModal();
    } catch (err) {
        console.error('Save service item error:', err);
        showNotification("Failed to save service item.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export function handleDeleteServiceItem(itemId) {
    if (!hasPermission(state.userRole, 'manage_services')) {
        showNotification("You don't have permission to delete service items.", true);
        return;
    }
    const item = (state.serviceCatalogCache || []).find(i => i.id === itemId);
    if (!item) return;
    showConfirmModal(
        'Delete Service Item',
        `Delete "${item.name}" from the Service Catalog? (Past Work Orders remain intact.)`,
        async () => {
            showLoadingOverlay();
            try {
                await deleteDoc(doc(state.db, 'service_catalog', itemId));
                writeAuditLog({ action: 'SERVICE_ITEM_DELETED', entityType: 'service_catalog', entityId: itemId, summary: `Deleted service catalog item "${item.name}"` });
                showNotification(`Deleted "${item.name}".`);
            } catch (err) {
                console.error('Delete service item error:', err);
                showNotification("Failed to delete service item.", true);
            } finally {
                hideLoadingOverlay();
            }
        }
    );
}

// ============================================================================
// Tier 1 (v3.21.0): Immutable Audit Logs, 3-Quote RFQ & Asset Cost History
// ============================================================================

/**
 * Appends an immutable entry to Firestore `audit_logs`. Non-blocking so primary actions never fail.
 */
export async function writeAuditLog({ action, entityType = 'system', entityId = '', summary = '', meta = null }) {
    try {
        if (!state.db || !state.userId || !action) return;
        const payload = {
            action: String(action),
            entityType: String(entityType || 'system'),
            entityId: String(entityId || ''),
            summary: String(summary || ''),
            actorUid: state.userId,
            actorEmail: state.auth?.currentUser?.email || '',
            actorRole: normalizeRole(state.userRole),
            createdAt: serverTimestamp(),
            createdAtIso: new Date().toISOString()
        };
        if (meta && typeof meta === 'object') payload.meta = meta;
        await addDoc(collection(state.db, 'audit_logs'), payload);
    } catch (err) {
        console.warn('Audit log write skipped:', err?.message || err);
    }
}

export async function handleSaveRfqQuotes(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'place_purchase_orders') && !hasPermission(state.userRole, 'approve_requests')) {
        showNotification("You don't have permission to save vendor RFQ quotes.", true);
        return;
    }
    const reqId = (document.getElementById('rfq-request-id')?.value || '').trim();
    if (!reqId) return;
    const winnerIdx = Number(document.querySelector('input[name="rfq-winner"]:checked')?.value ?? 0);
    const rfqJustification = (document.getElementById('rfq-justification')?.value || '').trim();
    const quotes = [];
    for (let i = 0; i < 3; i++) {
        const vendorName = (document.getElementById(`rfq-vendor-${i}`)?.value || '').trim();
        const totalPriceRaw = document.getElementById(`rfq-price-${i}`)?.value;
        const deliveryDays = (document.getElementById(`rfq-days-${i}`)?.value || '').trim();
        const paymentTerms = normalizePaymentTerm(document.getElementById(`rfq-terms-${i}`)?.value);
        const notes = (document.getElementById(`rfq-notes-${i}`)?.value || '').trim();
        if (!vendorName && (totalPriceRaw === '' || totalPriceRaw === undefined)) continue;
        if (!vendorName) {
            showNotification(`Please enter vendor name for Quote #${i + 1}.`, true);
            return;
        }
        quotes.push({
            slot: i,
            vendorName,
            totalPrice: Math.max(0, roundQty(parseFloat(totalPriceRaw) || 0, 2)),
            deliveryDays: deliveryDays === '' ? '' : String(Math.max(0, parseInt(deliveryDays, 10) || 0)),
            paymentTerms,
            notes,
            selected: i === winnerIdx
        });
    }
    if (quotes.length === 0) {
        showNotification("Enter at least one vendor quote before saving.", true);
        return;
    }
    if (!quotes.some(q => q.selected)) quotes[0].selected = true;

    const userEmail = state.auth?.currentUser?.email || normalizeRole(state.userRole);
    showLoadingOverlay();
    try {
        const patch = {
            rfqQuotes: quotes,
            rfqJustification,
            rfqUpdatedAt: serverTimestamp(),
            rfqUpdatedByEmail: userEmail
        };
        await updateDoc(doc(state.db, 'requests', reqId), patch);
        patchRequestInCaches(reqId, { ...patch, rfqUpdatedAt: new Date().toISOString() });
        writeAuditLog({
            action: 'RFQ_SAVED',
            entityType: 'request',
            entityId: reqId,
            summary: `Saved ${quotes.length} RFQ quote(s); winner: ${quotes.find(q => q.selected)?.vendorName || 'N/A'}`
        });
        hideRfqModal();
        renderApprovals(state.allRequestsCache);
        const updatedReq = (state.allRequestsCache || []).find(r => r.id === reqId);
        if (updatedReq) showRequestDetailsModal(updatedReq);
        showNotification(`Saved ${quotes.length} RFQ vendor quote(s)!`);
    } catch (err) {
        console.error('Save RFQ quotes error:', err);
        showNotification("Failed to save RFQ comparison quotes.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export function downloadRfqPdf(requestId) {
    const req = (state.allRequestsCache || []).find(r => r.id === requestId);
    if (!req) { showNotification("Request record not found.", true); return; }
    const quotes = (Array.isArray(req.rfqQuotes) ? req.rfqQuotes : []).filter(q => q && String(q.vendorName || '').trim());
    if (quotes.length === 0) { showNotification("No RFQ quotes saved for this order yet.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF libraries not loaded. Please refresh.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const refCode = getDisplayRequestRef(req);
        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'BID COMPARISON / RFQ SHEET',
            voucherCode: `RFQ: ${refCode}`,
            rightSubline: `Date: ${formatShortDate(req.rfqUpdatedAt || req.createdAt)}`
        });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(9);
        pdf.text(`Department: ${req.department || 'N/A'}   |   Prepared By: ${req.rfqUpdatedByEmail || req.orderedByEmail || ''}`, margin, y); y += 6;
        if (req.purpose) { pdf.text(`Purpose: ${req.purpose}`, margin, y, { maxWidth: 182 }); y += 6; }

        const body = quotes.map((q, idx) => [
            idx + 1,
            `${q.vendorName}${q.selected ? ' [WINNER]' : ''}`,
            formatMoney(q.totalPrice || 0, cfg.currency),
            q.deliveryDays ? `${q.deliveryDays} day(s)` : '—',
            normalizePaymentTerm(q.paymentTerms || ''),
            q.notes || '—'
        ]);
        pdf.autoTable({
            head: [['#', 'Vendor / Bidder', 'Total Quote', 'Delivery', 'Payment Terms', 'Notes / Warranty']],
            body, startY: y, theme: 'grid',
            headStyles: { fillColor: palette.secondary, fontSize: 8, textColor: [255, 255, 255] },
            styles: { fontSize: 8, cellPadding: 2.3 },
            columnStyles: {
                0: { halign: 'center', cellWidth: 10 },
                2: { halign: 'right', cellWidth: 28, fontStyle: 'bold' },
                3: { halign: 'center', cellWidth: 22 }
            },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 7;
        if (req.rfqJustification) {
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(9);
            pdf.text('Award / Selection Justification:', margin, y); y += 5;
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8.5);
            pdf.text(req.rfqJustification, margin, y, { maxWidth: 182 }); y += 10;
        }
        drawVoucherSignatures(pdf, [
            { label: 'Procurement', stamp: req.rfqUpdatedByEmail ? req.rfqUpdatedByEmail.split('@')[0] : '' },
            { label: 'Finance', stamp: '' },
            { label: 'General Manager', stamp: req.processedByEmail ? req.processedByEmail.split('@')[0] : '' }
        ], y, palette);
        drawVoucherFooter(pdf, cfg, 'RFQ');
        saveJsPdfDocument(pdf, `RFQ_${refCode.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("RFQ Bid Comparison PDF downloaded!");
    } catch (err) {
        console.error('RFQ PDF error:', err);
        showNotification("Could not generate RFQ PDF.", true);
    }
}

export async function handleOpenAssetHistory(assetRef, assetName) {
    const cleanRef = String(assetRef || '').trim();
    const cleanName = String(assetName || '').trim();
    showLoadingOverlay();
    try {
        let orders = [];
        if (cleanRef) {
            try {
                const q = query(
                    collection(state.db, 'requests'),
                    where('assetReference', '==', cleanRef),
                    limit(100)
                );
                const snap = await getDocs(q);
                orders = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(o => isServiceRequest(o));
            } catch (err) {
                console.warn('Asset history query fallback to cache:', err?.message || err);
                orders = (state.allRequestsCache || []).filter(o => isServiceRequest(o) && String(o.assetReference || '').trim().toLowerCase() === cleanRef.toLowerCase());
            }
        } else if (cleanName) {
            orders = (state.allRequestsCache || []).filter(o =>
                isServiceRequest(o) &&
                (o.items || []).some(it => String(it.name || '').toLowerCase().includes(cleanName.toLowerCase()))
            );
        }
        showAssetHistoryModal(cleanRef, cleanName, orders);
    } finally {
        hideLoadingOverlay();
    }
}

export async function handleLoadAuditLogs() {
    if (!hasPermission(state.userRole, 'view_audit_logs')) {
        showNotification("You don't have permission to view audit logs.", true);
        return;
    }
    const fromEl = document.getElementById('audit-from-date');
    const toEl = document.getElementById('audit-to-date');
    const statusEl = document.getElementById('audit-logs-status');
    const today = new Date();
    const d30 = new Date();
    d30.setDate(today.getDate() - 30);
    if (fromEl && !fromEl.value) fromEl.value = getLocalDateIsoString(d30);
    if (toEl && !toEl.value) toEl.value = getLocalDateIsoString(today);
    const bounds = validateDateRangeBounds(fromEl?.value, toEl?.value, { maxDays: 366 });
    if (!bounds.valid) {
        showNotification(bounds.error, true);
        return;
    }
    showLoadingOverlay();
    try {
        const q = query(
            collection(state.db, 'audit_logs'),
            where('createdAt', '>=', Timestamp.fromDate(bounds.startDate)),
            where('createdAt', '<=', Timestamp.fromDate(bounds.endDate)),
            orderBy('createdAt', 'desc'),
            limit(200)
        );
        const snap = await getDocs(q);
        const logs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        renderAuditLogsTable(logs);
        if (statusEl) {
            statusEl.textContent = `Showing ${logs.length} audit event(s) from ${fromEl.value} to ${toEl.value}${logs.length >= 200 ? ' (max 200 shown — narrow date range for more)' : ''}.`;
        }
    } catch (err) {
        console.error('Load audit logs error:', err);
        showNotification("Failed to load audit logs. Check permissions.", true);
        if (statusEl) statusEl.textContent = 'Error loading audit logs.';
    } finally {
        hideLoadingOverlay();
    }
}

// ============================================================================
// Tier 2 (v3.22.0): RSN Return-to-Store, Waste/Staff-Meal Log & STV Transfers
// ============================================================================

export async function handleReturnToStoreSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'issue_store_stock')) {
        showNotification("You don't have permission to receive returned stock into Store.", true);
        return;
    }
    const reqId = (document.getElementById('rsn-request-id')?.value || '').trim();
    const reason = (document.getElementById('rsn-reason')?.value || '').trim();
    if (!reqId || !reason) {
        showNotification("Please enter a return reason.", true);
        return;
    }
    const qtyMap = {};
    let totalCount = 0;
    document.querySelectorAll('#rsn-form .rsn-qty-input').forEach(inp => {
        const q = roundQty(Math.max(0, parseFloat(inp.value) || 0), 3);
        if (q > 0) {
            qtyMap[parseInt(inp.dataset.index, 10)] = q;
            totalCount += q;
        }
    });
    if (totalCount <= 0) {
        showNotification("Enter at least 1 item quantity to return to Store.", true);
        return;
    }

    const reqRef = doc(state.db, 'requests', reqId);
    const userEmail = state.auth?.currentUser?.email || normalizeRole(state.userRole);
    const rsnNo = `RSN-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`;
    showLoadingOverlay();
    try {
        const preSnap = await getDoc(reqRef);
        if (!preSnap.exists()) { showNotification("Request not found.", true); return; }
        const preItems = preSnap.data().items || [];
        const resolvedRefs = new Map();
        for (let i = 0; i < preItems.length; i++) {
            if (!qtyMap[i]) continue;
            const ref = await resolveInventoryDocRef(preItems[i]);
            if (ref) resolvedRefs.set(i, ref);
        }

        const result = await runTransaction(state.db, async (tx) => {
            const snap = await tx.get(reqRef);
            if (!snap.exists()) throw new ValidationError("Request not found.");
            const live = snap.data();
            if (!['Partially Issued', 'Issued'].includes(live.status)) {
                throw new ValidationError(`Status "${live.status}" is not eligible for Return-to-Store.`);
            }
            const uniqueInv = new Map();
            for (const ref of resolvedRefs.values()) {
                if (!uniqueInv.has(ref.id)) {
                    const invSnap = await tx.get(ref);
                    if (!invSnap.exists()) throw new ValidationError("Referenced Store item no longer exists.");
                    uniqueInv.set(ref.id, { ref, data: invSnap.data(), stock: Number(invSnap.data().stock || 0) });
                }
            }
            const items = (live.items || []).map(it => ({ ...it }));
            const movements = [];
            const summaryParts = [];
            let returnValue = 0;
            for (let i = 0; i < items.length; i++) {
                const retQty = qtyMap[i];
                if (!retQty) continue;
                const it = items[i];
                const issued = Number(it.issuedQuantity || 0);
                const prevRet = Number(it.returnedToStoreQuantity || 0);
                if (retQty > (issued - prevRet + 0.0001)) {
                    throw new ValidationError(`Cannot return ${retQty} of ${it.name} (max returnable: ${roundQty(issued - prevRet, 3)}).`);
                }
                const invRef = resolvedRefs.get(i);
                const invState = invRef ? uniqueInv.get(invRef.id) : null;
                if (!invState) throw new ValidationError(`Store SKU not linked for "${it.name}".`);
                const factor = Number(it.conversionFactor) || getUnitConversionFactor(it.unit, invState.data.unit, invState.data.packageSize);
                const baseQty = roundQty(retQty * factor, 3);
                const prevStock = invState.stock;
                invState.stock = roundQty(prevStock + baseQty, 3);
                const unitPrice = Number((it.actualPrice > 0 ? it.actualPrice : it.price) || invState.data.price || 0);
                const val = roundQty(retQty * unitPrice, 2);
                returnValue = roundQty(returnValue + val, 2);
                it.returnedToStoreQuantity = roundQty(prevRet + retQty, 3);
                summaryParts.push(`${retQty}x ${it.name}`);
                movements.push(buildMovementEntry({
                    itemId: invState.ref.id,
                    itemName: it.name,
                    category: invState.data.category || 'General',
                    type: 'IN',
                    quantity: baseQty,
                    previousStock: prevStock,
                    newStock: invState.stock,
                    unitPrice,
                    department: live.department || 'Department',
                    recipient: 'Central Store',
                    reason: `RSN ${rsnNo}: ${reason} (Ref #${reqId.substring(0, 8)})`
                }));
            }
            const nextReturnedTotal = roundQty(Number(live.returnedToStoreTotal || 0) + returnValue, 2);
            const nextHistory = [
                ...(Array.isArray(live.rsnHistory) ? live.rsnHistory : []),
                { rsnNo, date: getLocalDateIsoString(), summary: summaryParts.join(', '), reason, returnValue, recordedByEmail: userEmail, recordedAt: new Date().toISOString() }
            ];
            uniqueInv.forEach(s => tx.update(s.ref, { stock: s.stock, updatedAt: serverTimestamp() }));
            movements.forEach(m => tx.set(doc(collection(state.db, 'stock_movements')), m));
            const patch = { items, returnedToStoreTotal: nextReturnedTotal, rsnHistory: nextHistory };
            tx.update(reqRef, patch);
            return { patch, returnValue };
        });

        hideRsnModal();
        patchRequestInCaches(reqId, result.patch);
        renderBudgets(state.budgetsCache, state.allRequestsCache);
        writeAuditLog({ action: 'RSN_RECORDED', entityType: 'request', entityId: reqId, summary: `RSN ${rsnNo} (+Store, -${formatMoney(result.returnValue, getHotelSettings().currency)} dept spend): ${reason}` });
        const updatedReq = (state.allRequestsCache || []).find(r => r.id === reqId);
        if (updatedReq) showRequestDetailsModal(updatedReq);
        showNotification(`Return-to-Store Slip ${rsnNo} recorded! Dept budget credited ${formatMoney(result.returnValue, getHotelSettings().currency)}.`);
    } catch (err) {
        if (err instanceof ValidationError) showNotification(err.message, true);
        else {
            console.error('RSN submit error:', err);
            showNotification("Failed to record return to store.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

export function downloadRsnPdf(reqId) {
    const req = (state.allRequestsCache || []).find(r => r.id === reqId);
    if (!req || !Array.isArray(req.rsnHistory) || req.rsnHistory.length === 0) {
        showNotification("No Return-to-Store slips recorded on this request.", true);
        return;
    }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF libraries not loaded.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const rsnCode = getDisplayVoucherCode(req, 'RSN');
        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'DEPARTMENT RETURN-TO-STORE SLIP (RSN)',
            voucherCode: rsnCode,
            rightSubline: `Ref: ${getDisplayRequestRef(req)}`
        });
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(9);
        pdf.text(`Department: ${req.department || 'N/A'}   |   Total Credited: ${formatMoney(req.returnedToStoreTotal || 0, cfg.currency)}`, margin, y); y += 6;
        const body = req.rsnHistory.map((r, i) => [i + 1, r.rsnNo || 'RSN', r.date || '', r.summary || '', r.reason || '', formatMoney(r.returnValue || 0, cfg.currency), r.recordedByEmail || '']);
        pdf.autoTable({
            head: [['#', 'RSN #', 'Date', 'Items Returned', 'Reason', 'Value', 'Recorded By']],
            body, startY: y, theme: 'grid',
            headStyles: { fillColor: palette.secondary, fontSize: 7.8, textColor: [255, 255, 255] },
            styles: { fontSize: 7.8, cellPadding: 2.1 },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 8;
        drawVoucherSignatures(pdf, [
            { label: 'Returned By (Dept)', stamp: '' },
            { label: 'Received By (Store)', stamp: '' },
            { label: 'Finance', stamp: '' }
        ], y, palette);
        drawVoucherFooter(pdf, cfg, 'RSN');
        saveJsPdfDocument(pdf, `RSN_${rsnCode.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification("Return-to-Store Slip (RSN) PDF downloaded!");
    } catch (err) {
        console.error('RSN PDF error:', err);
        showNotification("Could not generate RSN PDF.", true);
    }
}

export async function handleWasteLogSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'issue_store_stock') && !hasPermission(state.userRole, 'adjust_inventory_stock')) {
        showNotification("You don't have permission to record waste or staff-meal write-offs.", true);
        return;
    }
    const itemId = (document.getElementById('waste-item-id')?.value || '').trim();
    const qty = roundQty(Math.max(0, parseFloat(document.getElementById('waste-quantity')?.value) || 0), 3);
    const wasteReason = (document.getElementById('waste-reason')?.value || WASTE_REASONS[0]).trim();
    const department = (document.getElementById('waste-department')?.value || state.userDepartment || 'Store').trim();
    const notes = (document.getElementById('waste-notes')?.value || '').trim();
    const rawPhotoUrl = (document.getElementById('waste-photo-url')?.value || '').trim();
    const photoFile = document.getElementById('waste-photo-file')?.files?.[0] || null;

    if (!itemId || qty <= 0 || !notes) {
        showNotification("Item, positive quantity, and write-off notes are required.", true);
        return;
    }
    let photoUrl = '';
    if (rawPhotoUrl) {
        const v = validateSafeAttachmentUrl(rawPhotoUrl);
        if (!v.valid) { showNotification(v.error || 'Invalid photo URL (must be https://).', true); return; }
        photoUrl = v.url;
    }

    showLoadingOverlay();
    try {
        if (photoFile) {
            const fv = validateAttachmentFile(photoFile);
            if (!fv.valid) { showNotification(fv.error, true); return; }
            const cfgSnap = await getDoc(doc(state.db, 'settings', 'attachments'));
            const cfgData = cfgSnap.exists() ? cfgSnap.data() : {};
            const cloudName = cfgData.cloudName || cfgData.cloudinaryCloudName || '';
            const uploadPreset = cfgData.uploadPreset || cfgData.cloudinaryUploadPreset || '';
            if (cloudName && uploadPreset) {
                const uploaded = await uploadAttachmentToCloudinary({
                    file: photoFile,
                    cloudName,
                    uploadPreset,
                    folder: cfgData.folder ? `${cfgData.folder}/waste` : 'hotel-po-waste'
                });
                photoUrl = uploaded.secureUrl || uploaded.url || photoUrl;
            }
        }

        const itemRef = doc(state.db, 'inventory', itemId);
        const userEmail = state.auth?.currentUser?.email || normalizeRole(state.userRole);
        const res = await runTransaction(state.db, async (tx) => {
            const snap = await tx.get(itemRef);
            if (!snap.exists()) throw new ValidationError("Inventory item not found.");
            const data = snap.data();
            const liveStock = Number(data.stock || 0);
            if (qty > liveStock + 0.0001) {
                throw new ValidationError(`Write-off qty (${qty}) exceeds available stock (${liveStock}).`);
            }
            const nextStock = roundQty(Math.max(0, liveStock - qty), 3);
            const unitPrice = Number(data.price || 0);
            const wasteValue = roundQty(qty * unitPrice, 2);
            tx.update(itemRef, { stock: nextStock, updatedAt: serverTimestamp() });
            tx.set(doc(collection(state.db, 'stock_movements')), {
                ...buildMovementEntry({
                    itemId,
                    itemName: data.name || 'Item',
                    category: data.category || 'General',
                    type: 'OUT',
                    quantity: qty,
                    previousStock: liveStock,
                    newStock: nextStock,
                    unitPrice,
                    department,
                    recipient: wasteReason,
                    reason: `[${wasteReason}] ${notes}`
                }),
                entryKind: 'WASTE',
                wasteReason,
                wasteValue,
                ...(photoUrl ? { photoUrl } : {})
            });
            return { name: data.name || 'Item', wasteValue, nextStock };
        });

        hideWasteModal();
        writeAuditLog({ action: 'WASTE_LOGGED', entityType: 'inventory', entityId: itemId, summary: `${wasteReason}: ${qty} of ${res.name} (${formatMoney(res.wasteValue, getHotelSettings().currency)}) by ${userEmail} — ${notes}` });
        showNotification(`Recorded ${wasteReason} write-off for ${res.name} (${formatMoney(res.wasteValue, getHotelSettings().currency)}).`);
    } catch (err) {
        if (err instanceof ValidationError) showNotification(err.message, true);
        else {
            console.error('Waste log error:', err);
            showNotification("Failed to record waste / staff-meal entry.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

export async function handleLoadWasteReport() {
    if (!hasPermission(state.userRole, 'view_audit_logs') && !hasPermission(state.userRole, 'manage_inventory') && !hasPermission(state.userRole, 'issue_store_stock')) {
        showNotification("You don't have permission to load waste summaries.", true);
        return;
    }
    const fromEl = document.getElementById('waste-from-date');
    const toEl = document.getElementById('waste-to-date');
    const today = new Date();
    const first = new Date(today.getFullYear(), today.getMonth(), 1);
    if (fromEl && !fromEl.value) fromEl.value = getLocalDateIsoString(first);
    if (toEl && !toEl.value) toEl.value = getLocalDateIsoString(today);
    const bounds = validateDateRangeBounds(fromEl?.value, toEl?.value, { maxDays: 366 });
    if (!bounds.valid) { showNotification(bounds.error, true); return; }
    showLoadingOverlay();
    try {
        const q = query(
            collection(state.db, 'stock_movements'),
            where('createdAt', '>=', Timestamp.fromDate(bounds.startDate)),
            where('createdAt', '<=', Timestamp.fromDate(bounds.endDate)),
            orderBy('createdAt', 'desc'),
            limit(500)
        );
        const snap = await getDocs(q);
        const moves = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        renderWasteSummary(moves);
    } catch (err) {
        console.error('Waste summary error:', err);
        showNotification("Failed to load waste summary.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export async function handleStoreTransferSubmit(e) {
    e.preventDefault();
    if (!hasPermission(state.userRole, 'issue_store_stock') && !hasPermission(state.userRole, 'manage_inventory')) {
        showNotification("You don't have permission to perform internal store transfers.", true);
        return;
    }
    const itemId = (document.getElementById('transfer-item-id')?.value || '').trim();
    const fromStore = (document.getElementById('transfer-from-store')?.value || '').trim();
    const toStore = (document.getElementById('transfer-to-store')?.value || '').trim();
    const qty = roundQty(Math.max(0, parseFloat(document.getElementById('transfer-qty')?.value) || 0), 3);
    const recipient = (document.getElementById('transfer-recipient')?.value || '').trim();
    const notes = (document.getElementById('transfer-notes')?.value || '').trim();

    if (!itemId || !fromStore || !toStore || qty <= 0 || !recipient) {
        showNotification("All transfer fields and positive quantity are required.", true);
        return;
    }
    if (fromStore.toLowerCase() === toStore.toLowerCase()) {
        showNotification("Source and destination stores must be different.", true);
        return;
    }

    const defaultStore = getHotelSettings().receivingStoreName || 'Central Store';
    const year = new Date().getFullYear();
    const counterRef = doc(state.db, 'counters', `requests_${year}`);
    const itemRef = doc(state.db, 'inventory', itemId);
    const transferRef = doc(collection(state.db, 'store_transfers'));
    const userEmail = state.auth?.currentUser?.email || normalizeRole(state.userRole);

    showLoadingOverlay();
    try {
        const transferDoc = await runTransaction(state.db, async (tx) => {
            const [itemSnap, counterSnap] = await Promise.all([tx.get(itemRef), tx.get(counterRef)]);
            if (!itemSnap.exists()) throw new ValidationError("Inventory item not found.");
            const data = itemSnap.data();
            const locRes = computeLocationStockAfterTransfer(data.stockByLocation, data.stock, fromStore, toStore, qty, defaultStore);
            if (!locRes.valid) throw new ValidationError(locRes.error);

            const curSeq = counterSnap.exists() ? Number(counterSnap.data().STV || 0) : 0;
            const nextSeq = curSeq + 1;
            const stvNo = formatRequestNumber('STV', year, nextSeq);
            if (counterSnap.exists()) {
                tx.update(counterRef, { STV: nextSeq, year, updatedAt: serverTimestamp() });
            } else {
                tx.set(counterRef, { PO: 0, REQ: 0, WO: 0, STV: nextSeq, year, updatedAt: serverTimestamp() });
            }
            tx.update(itemRef, { stockByLocation: locRes.stockByLocation, updatedAt: serverTimestamp() });
            const payload = {
                stvNo,
                date: getLocalDateIsoString(),
                itemId,
                itemName: data.name || 'Item',
                unit: data.unit || 'Each',
                quantity: qty,
                fromStore,
                toStore,
                recipient,
                notes,
                createdByUid: state.userId || '',
                createdByEmail: userEmail,
                createdAt: serverTimestamp()
            };
            tx.set(transferRef, payload);
            return { id: transferRef.id, ...payload };
        });

        state.transfersCache = [transferDoc, ...(state.transfersCache || []).filter(t => t.id !== transferDoc.id)];
        hideTransferModal();
        writeAuditLog({ action: 'STORE_TRANSFER', entityType: 'store_transfer', entityId: transferDoc.id, summary: `${transferDoc.stvNo}: ${qty} ${transferDoc.unit} ${transferDoc.itemName} (${fromStore} -> ${toStore})` });
        showNotification(`Transferred ${qty} ${transferDoc.unit} of ${transferDoc.itemName} (${transferDoc.stvNo})!`);
        downloadStvPdf(transferDoc.id);
    } catch (err) {
        if (err instanceof ValidationError) showNotification(err.message, true);
        else {
            console.error('Store transfer error:', err);
            showNotification("Failed to record store transfer.", true);
        }
    } finally {
        hideLoadingOverlay();
    }
}

export async function handleLoadTransferHistory() {
    showLoadingOverlay();
    try {
        const q = query(collection(state.db, 'store_transfers'), orderBy('createdAt', 'desc'), limit(50));
        const snap = await getDocs(q);
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        state.transfersCache = list;
        showTransferHistoryModal(list);
    } catch (err) {
        console.error('Load transfer history error:', err);
        showNotification("Failed to load store transfer log.", true);
    } finally {
        hideLoadingOverlay();
    }
}

export function downloadStvPdf(transferId) {
    const t = (state.transfersCache || []).find(x => x.id === transferId);
    if (!t) { showNotification("Transfer record not found.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF libraries not loaded.", true); return; }
    try {
        const cfg = getHotelSettings();
        const palette = getVoucherPalette(cfg.voucherTheme);
        const pdf = new jsPDF('p', 'mm', 'a4');
        const margin = 14;
        const stvCode = t.stvNo || `STV-${String(t.id || '').slice(0, 8).toUpperCase()}`;
        let y = drawOfficialVoucherHeader(pdf, {
            cfg, palette,
            title: 'STORE TRANSFER VOUCHER (STV)',
            voucherCode: stvCode,
            rightSubline: `Date: ${t.date || getLocalDateIsoString()}`
        });
        pdf.autoTable({
            head: [['From Store', 'To Sub-Store', 'Item', 'Unit', 'Qty', 'Received By']],
            body: [[t.fromStore || '', t.toStore || '', t.itemName || '', t.unit || 'Each', t.quantity || 0, t.recipient || '']],
            startY: y, theme: 'grid',
            headStyles: { fillColor: palette.secondary, fontSize: 8.5, textColor: [255, 255, 255] },
            styles: { fontSize: 8.5, cellPadding: 2.8 },
            margin: { left: margin, right: margin }
        });
        y = pdf.lastAutoTable.finalY + 7;
        if (t.notes) {
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(8.5);
            pdf.text(`Notes: ${t.notes}`, margin, y, { maxWidth: 182 }); y += 8;
        }
        drawVoucherSignatures(pdf, [
            { label: 'Issued By', stamp: t.createdByEmail ? t.createdByEmail.split('@')[0] : '' },
            { label: 'Received By', stamp: t.recipient || '' },
            { label: 'Store Controller', stamp: '' }
        ], y, palette);
        drawVoucherFooter(pdf, cfg, 'STV');
        saveJsPdfDocument(pdf, `STV_${stvCode.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`);
        showNotification(`STV PDF ${stvCode} downloaded!`);
    } catch (err) {
        console.error('STV PDF error:', err);
        showNotification("Could not generate STV PDF.", true);
    }
}

// ============================================================================
// Tier 3 (v3.23.0): QR Code Generator & Printable Store Shelf Labels PDF
// ============================================================================

export function generateQrDataUrl(text) {
    try {
        if (typeof globalThis.qrcode !== 'function' || !text) return null;
        const qr = globalThis.qrcode(0, 'M');
        qr.addData(String(text));
        qr.make();
        return qr.createDataURL(4, 1);
    } catch (err) {
        console.warn('QR generation skipped:', err?.message || err);
        return null;
    }
}

export function downloadShelfLabelsPdf() {
    if (!hasPermission(state.userRole, 'manage_inventory') && !hasPermission(state.userRole, 'issue_store_stock') && !hasPermission(state.userRole, 'receive_po_goods')) {
        showNotification("You don't have permission to print shelf labels.", true);
        return;
    }
    const items = [...(state.inventoryItemsCache || [])];
    if (items.length === 0) { showNotification("No inventory items to print labels for.", true); return; }
    const jsPDF = getJsPdfInstance();
    if (!jsPDF) { showNotification("PDF libraries not loaded.", true); return; }
    try {
        const cfg = getHotelSettings();
        const pdf = new jsPDF('p', 'mm', 'a4');
        const cols = 3;
        const margin = 12;
        const gap = 4;
        const cardW = (pdf.internal.pageSize.getWidth() - margin * 2 - gap * (cols - 1)) / cols;
        const cardH = 34;
        const rowsPerPage = 7;
        items.forEach((item, idx) => {
            if (idx > 0 && idx % (cols * rowsPerPage) === 0) pdf.addPage();
            const pos = idx % (cols * rowsPerPage);
            const r = Math.floor(pos / cols);
            const c = pos % cols;
            const x = margin + c * (cardW + gap);
            const y = margin + r * (cardH + gap);
            const code = formatItemCode(item);
            pdf.setDrawColor(160);
            pdf.setLineWidth(0.25);
            pdf.roundedRect(x, y, cardW, cardH, 2, 2);
            const qrUrl = generateQrDataUrl(buildVerifyQrUrl(code, 'sku'));
            if (qrUrl) {
                pdf.addImage(qrUrl, 'PNG', x + 3, y + 6, 22, 22, undefined, 'FAST');
            }
            pdf.setFont('helvetica', 'bold');
            pdf.setFontSize(8);
            pdf.setTextColor(26, 54, 93);
            pdf.text(String(item.name || 'Item').slice(0, 26), x + 27, y + 10, { maxWidth: cardW - 29 });
            pdf.setFont('courier', 'bold');
            pdf.setFontSize(7.5);
            pdf.setTextColor(60);
            pdf.text(`SKU: ${code}`, x + 27, y + 19);
            pdf.setFont('helvetica', 'normal');
            pdf.setFontSize(7);
            pdf.text(`Unit: ${item.unit || 'Each'}  Min: ${Number(item.min || 0)}`, x + 27, y + 24);
            pdf.setTextColor(120);
            pdf.text(String(cfg.hotelName || '').slice(0, 22), x + 27, y + 29);
        });
        saveJsPdfDocument(pdf, `Store_Shelf_QR_Labels_${getLocalDateIsoString()}.pdf`);
        showNotification(`Generated ${items.length} QR shelf label(s)!`);
    } catch (err) {
        console.error('Shelf QR labels error:', err);
        showNotification("Could not generate shelf labels PDF.", true);
    }
}

