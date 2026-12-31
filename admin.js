/* ============================================================
   FAEE — Admin Console (admin.js)
   Dependency-free dashboard controller for admin.html.

   Security & data flow:
   · Admin sign-in goes through POST /api/admin/login (credentials are
     verified on the server against faee-backend/.env). Only responses
     carrying a valid admin token/user are accepted. The admin token is
     persisted as faee_admin_token + faee_admin_session in localStorage
     (token mirrored in sessionStorage) and restored on reload, then
     sent as Authorization: Bearer with credentials: 'include'.
   · Sign-in never falls back to local sessions or bundled data: if the
     backend is unreachable or rejects the login, the console stays on
     the login gate and displays the real error. Persisted sessions are
     only reopened after GET /api/admin/me confirms an admin user.
   · Sign-out revokes the token server-side (POST /api/auth/logout),
     clears accessible auth cookies and the persisted admin session
     keys, then returns to the Admin login screen.
   · Login fields are hardened by store/auth-guard.js: readonly until
     the first gesture, autocomplete="new-password", data-lpignore and
     unique rotating names, with value="" on mount, focus, pageshow
     (including e.persisted) and sign-out.
   · 401/403 responses immediately clear the local session and return
     to the login gate — customer tokens never unlock this console.
   · Every dashboard number is rendered from live API responses:
       GET   /api/admin/overview
       GET   /api/admin/orders          (live orders)
       GET   /api/admin/archive         (History / Monthly Summary)
       GET   /api/admin/customers
       PATCH /api/admin/orders/:id/status
       PATCH /api/admin/orders/:id/archive   (Move to History / Restore)
       DELETE /api/admin/orders/:id          (Permanent Delete from History)
       PATCH /api/admin/orders/:id/eta
   · Moving an order to History never deletes it: Shipped / Delivered rows
     leave Live Orders, keep their product + delivery details and stay in
     monthly analytics until an admin permanently deletes them from History.
   · All dynamic strings are HTML-escaped before insertion.
   ============================================================ */

(() => {
  'use strict';

  /* Persisted admin session (localStorage + token mirrored in sessionStorage).
     Cleared only on explicit sign-out / expired session. */
  const SESSION_KEY = 'faee_admin_session';
  const TOKEN_KEY = 'faee_admin_token';
  const LEGACY_SESSION_KEY = 'faee_admin_session_v1';
  const ADMIN_KEY_PREFIX = 'faee_admin_';
  const AUTO_KEY = 'faee_admin_autorefresh_v1';
  const API_BASE_KEY = 'faee_api_base';
  const CATALOG_LKG_KEY = 'faee_admin_catalog_lkg_v1';
  /* Non-credential live keys that must survive admin auth purges. */
  const ADMIN_LIVE_KEYS = new Set([API_BASE_KEY, CATALOG_LKG_KEY]);
  const LEGACY_ADMIN_KEYS = [
    LEGACY_SESSION_KEY, AUTO_KEY,
    'faee_admin', 'faee_admin_auth', 'faee_admin_token', 'faee_admin_session',
    'faee_admin_user', 'faee_admin_email', 'faee_admin_password', 'faee_admin_pass',
    'faee_admin_cred', 'faee_admin_credential', 'faee_admin_credentials',
    'faee_admin_remember', 'faee_admin_remember_me', 'faee_admin_login',
    'faee_admin_login_email', 'faee_admin_login_password', 'faee_admin_last_email',
    'faee_admin_default_email', 'faee_admin_saved_email',
    'admin_email', 'admin_password', 'adminEmail', 'adminPassword',
    'faee_last_admin_email', 'faee_remember_admin_email',
    'faee_last_email', 'faee_saved_email', 'faee_default_email', 'faee_login_email',
    'faee_login_password', 'faee_saved_password', 'faee_default_password', 'faee_last_password',
    'faee_remember_email', 'faee_remember_password', 'faee_signin_email', 'faee_signin_password',
    'faee_auth_email', 'faee_auth_password', 'faee_credentials', 'faee_credential',
    'faee_remember', 'faee_remember_me', 'faee_customer_session', 'faee_customer_token',
    'faee_customer_user',
  ];
  const LEGACY_LOGIN_KEY_RE = /^(?:faee[._-]?)?(?:last|saved|default|remember|login|signin)[._-]?(?:email|password|pass|cred|credentials|user)(?:[._-]|$)/i;
  const AUTO_REFRESH_MS = 15000;
  /* Hard ceiling for every admin/catalog API call (including backend
     discovery and serverless cold starts), so the UI can never sit on
     "Syncing live data…" forever. */
  const REQUEST_TIMEOUT_MS = 15000;
  const CATALOG_TIMEOUT_MS = 6000;
  const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

  const VIEWS = ['overview', 'orders', 'archive', 'customers', 'catalog'];
  const VIEW_META = {
    overview: { kicker: 'Dashboard', title: 'Overview' },
    orders: { kicker: 'Fulfilment', title: 'Live Orders' },
    archive: { kicker: 'Monthly Summary', title: 'History & Monthly Summary' },
    customers: { kicker: 'Directory', title: 'Customers' },
    catalog: { kicker: 'Catalog & Storefront', title: 'Catalog / Storefront Manager' },
  };

  const FULFILMENT_FLOW = ['confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered'];
  const ORDER_STATUSES = ['confirmed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'];
  const ARCHIVABLE_STATUSES = ['shipped', 'delivered'];
  const DEFAULT_ETA_DAYS = 3;
  const MIN_ETA_DAYS = 1;
  const MAX_ETA_DAYS = 60;
  const DAY_MS = 24 * 60 * 60 * 1000;
  const STORE_TIMEZONE = 'Asia/Dubai';

  /* ---- Catalog CMS constants ---------------------------------------------- */
  const CATALOG_CATEGORIES = [
    { key: 'kaftan', label: 'Kaftan' },
    { key: 'hijabs', label: 'Hijabs' },
    { key: 'cordset', label: 'Cordsets' },
    { key: 'prayerwear', label: 'Prayer Wear' },
    { key: 'nightwear', label: 'Nightwear' },
    { key: 'maternity', label: 'Maternity Collections' },
    { key: 'kids', label: 'Kids' },
    { key: 'accessories', label: 'Accessories' },
  ];
  const CATALOG_SEASONS = ['All-Season', 'Winter', 'Ramadan/Eid', 'Summer', 'Autumn', 'Spring'];
  const CATALOG_SUBCATEGORIES = {
    kaftan: ['Kaftan Tops', 'Kaftan Cordset', 'Kaftan Nighties', 'Kaftan Shirt'],
    hijabs: ['Jersey Hijabs', 'Chiffon Hijabs', 'Shimmer Hijab', 'Printed Hijab'],
    cordset: ['Premium Cordset', 'Long Sleeve Cordset'],
    prayerwear: ["Women's Prayer Dresses", 'Kids Prayer Wear'],
    nightwear: ['Pyjama Set', 'Night Gowns'],
    maternity: ['Anarkali Nighties', 'Maxi Dress', 'Aura Cross Cut Cordset', 'Zipless Feeding Gown'],
    kids: ['Pattupaavada', 'Frocks'],
    accessories: ['Sleeve Covers', 'Other Accessories'],
  };
  const LEGACY_SUBCATEGORY_LABELS = {
    'Ribbed Nightwear Sets': 'Pyjama Set',
    'Ribbed Nightwear Set': 'Pyjama Set',
    'Ribbed Nightwear': 'Pyjama Set',
    'Pyjama Sets': 'Pyjama Set',
    'Night Gown': 'Night Gowns',
  };
  const canonicalSubcategoryLabel = (value) => {
    const label = String(value || '').trim();
    return LEGACY_SUBCATEGORY_LABELS[label] || label;
  };
  /* Filter-only collections follow the storefront order and include the
     virtual "New In" bucket (products flagged new_in, not a DB category). */
  const CATALOG_FILTER_COLLECTIONS = [
    { key: 'cordset', label: 'Cordsets' },
    { key: 'nightwear', label: 'Nightwear' },
    { key: 'hijabs', label: 'Hijabs' },
    { key: 'prayerwear', label: 'Prayer Wear' },
    { key: 'accessories', label: 'Accessories' },
    { key: 'kids', label: 'Kids' },
    { key: 'kaftan', label: 'Kaftan' },
    { key: 'maternity', label: 'Maternity Collections' },
    { key: 'new_in', label: 'New In' },
  ];
  const CATALOG_CHIP_CATEGORIES = [
    { key: 'all', label: 'All' },
    { key: 'kaftan', label: 'Kaftan' },
    { key: 'cordset', label: 'Cordsets' },
    { key: 'nightwear', label: 'Nightwear' },
    { key: 'hijabs', label: 'Hijabs' },
    { key: 'prayerwear', label: 'Prayer Wear' },
    { key: 'accessories', label: 'Accessories' },
    { key: 'kids', label: 'Kids' },
    { key: 'maternity', label: 'Maternity Collections' },
    { key: 'new_in', label: 'New In' },
  ];
  const CATALOG_FILTER_SEASONS = ['All-Season', 'Winter', 'Ramadan/Eid', 'Summer'];
  const CATALOG_VIEW_PRODUCTS = 'products';
  const CATALOG_VIEW_SNAPSHOTS = 'snapshots';
  const CATALOG_PAGE_SIZES = [25, 50, 100];
  const CATALOG_PAGE_SIZE_DEFAULT = 25;
  const CATALOG_BACKUP_PAGE_SIZE = 10;
  const CATALOG_SEARCH_DEBOUNCE_MS = 120;
  const SEARCH_DEBOUNCE_MS = 120;
  const CATALOG_BACKUP_SEARCH_DEBOUNCE_MS = 120;
  const CATALOG_UPLOAD_TIMEOUT_MS = 180000;
  /* Smart quality-safe image pipeline (mirrors backend imageStorageService):
     · files ≤ 4 MB and ≤ 2048 px longest side are uploaded untouched
     · only very large (> 4 MB) or oversized (> 2048 px) photos are resized
       to 2048 px max and re-encoded at 0.92 quality
     · any optimization failure keeps the original file for upload */
  const IMAGE_OPTIMIZE_THRESHOLD_BYTES = 4 * 1024 * 1024;
  const IMAGE_MAX_DIMENSION = 2048;
  const IMAGE_OPTIMIZE_QUALITY = 0.92;
  const CATALOG_IMAGE_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  const STATUS_LABELS = {
    confirmed: 'Confirmed',
    processing: 'Processing / Packed',
    shipped: 'Shipped',
    out_for_delivery: 'Out for Delivery',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
  };
  const STATUS_TONE = {
    confirmed: 'confirmed',
    processing: 'processing',
    shipped: 'shipped',
    out_for_delivery: 'delivery',
    delivered: 'delivered',
    cancelled: 'cancelled',
  };
  const STATUS_COLORS = {
    confirmed: '#3B6FB6',
    processing: '#C08A16',
    shipped: '#6B4FA8',
    out_for_delivery: '#0F766E',
    delivered: '#2E8B57',
    cancelled: '#B23A3A',
  };

  const ORDERS_EMPTY_TITLE = 'No orders match this view';
  const ORDERS_EMPTY_COPY = 'Try clearing the search or filters — new orders appear here automatically.';
  const ARCHIVE_EMPTY_TITLE = 'No history yet';
  const ARCHIVE_EMPTY_COPY = 'Move Shipped or Delivered orders to History from Live Orders. They stay here with product and delivery details until you permanently delete them.';

  const ICONS = {
    revenue: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 19h16"></path><path d="M6 15.5 10 11l3.2 3L18 8.5"></path><path d="M15.5 8.5H18V11"></path></svg>',
    orders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 8.5h14l-1.2 11a1.7 1.7 0 0 1-1.7 1.5H7.9a1.7 1.7 0 0 1-1.7-1.5L5 8.5z"></path><path d="M8.5 8.5V6.8a3.5 3.5 0 0 1 7 0v1.7"></path></svg>',
    pending: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="8.2"></circle><path d="M12 7.6V12l3 1.8"></path></svg>',
    delivered: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="8.2"></circle><path d="m8.2 12.2 2.6 2.6 5-5.4"></path></svg>',
    customers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="9.2" cy="8.4" r="3.4"></circle><path d="M2.8 20c1-3.5 3.4-5.4 6.4-5.4s5.4 1.9 6.4 5.4"></path><path d="M16.2 5.5a3.3 3.3 0 0 1 0 6"></path><path d="M18.2 14.9c1.6.8 2.7 2.4 3.1 4.5"></path></svg>',
    split: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z"></path><path d="M14.5 3.9A8.5 8.5 0 0 1 20.1 9.5h-5.6z"></path></svg>',
    archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3.5 7.5h17v3.2h-17z"></path><path d="M5 10.7V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-8.3"></path><path d="M9.8 14.2h4.4"></path></svg>',
    calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="4" y="5.5" width="16" height="14.5" rx="2"></rect><path d="M4 10h16"></path><path d="M8.5 3.5v4"></path><path d="M15.5 3.5v4"></path></svg>',
    details: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"></path><circle cx="12" cy="12" r="2.7"></circle></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 7h16"></path><path d="M9.5 7V4.8h5V7"></path><path d="M6.5 7l.9 12.2a1.6 1.6 0 0 0 1.6 1.5h6a1.6 1.6 0 0 0 1.6-1.5L17.5 7"></path><path d="M10 11v5.5"></path><path d="M14 11v5.5"></path></svg>',
    tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3.8 12.2V4.8a1 1 0 0 1 1-1h7.4l7.9 7.9a1.5 1.5 0 0 1 0 2.1l-6.1 6.1a1.5 1.5 0 0 1-2.1 0z"></path><circle cx="8.2" cy="8.2" r="1.3"></circle></svg>',
  };
  const WA_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20.5 11.6a8.5 8.5 0 0 1-12.4 7.6L3.5 20.5l1.3-4.4A8.5 8.5 0 1 1 20.5 11.6z"></path><path d="M8.8 9.1c.2-.5.5-.5.8-.5h.4c.2 0 .4.1.5.5l.7 1.6c.1.2 0 .4-.1.6l-.4.5c-.1.2-.2.3 0 .6.5.8 1.2 1.5 2.1 1.9.3.1.4.1.6-.1l.5-.5c.2-.2.4-.2.6-.1l1.6.8c.3.2.4.3.4.5 0 .6-.4 1.5-1 1.8-.5.3-1.3.4-2.1.2-1.5-.3-3-1.2-4.2-2.4-1-1-1.8-2.3-2.1-3.6-.2-.8-.1-1.4.2-1.8z"></path></svg>';

  const CATALOG_ICONS = {
    product: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M2 7h20v13H2V7zm6 6h3v2H8V13zm0 3h3v2H8v-2zm5 0h3v2h-3v-2zm5-3h3v2h-3V16zm2-7V4a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1zm0-6V4a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1z"></path></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
    save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline><polyline points="7 3 7 8 15 8"></polyline></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M23 4v3a10 10 0 0 1-3.46 6.92l-2.07 2.22a1 1 0 0 1-1.46 0L8.11 13.54a10 10 0 0 1-6.92-3.46H3v3a10 10 0 0 1 10-10h3a10 10 0 0 1 10 10"></path></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>',
  };

  const STATE_DEFAULTS = {
    view: 'overview',
    overview: null,
    orders: [],
    archivedOrders: [],
    customers: [],
    ordersStatus: 'all',
    ordersPayment: 'all',
    ordersSearch: '',
    archiveMonth: '',
    archiveMonthSig: '',
    customersSearch: '',
    activeOrderId: null,
    lastOrderTrigger: null,
    statusBusy: null,
    archiveBusy: null,
    deleteBusy: null,
    etaBusy: null,
    loading: false,
    loginBusy: false,
    autoRefresh: false,
    lastSync: null,
    navOpen: false,
    drawerHideTimer: null,
    toastTimer: null,
    resizeTimer: null,
    ordersFilterSig: '',
  };

  const state = {
    ...STATE_DEFAULTS,
    catalog: [],
    catalogAll: [],
    catalogFullTotal: 0,
    catalogLoaded: false,
    catalogEditing: null,
    catalogBusy: null,
    catalogView: CATALOG_VIEW_PRODUCTS,
    catalogFilter: { category: 'all', season: 'all', search: '' },
    catalogPage: 1,
    catalogPageSize: CATALOG_PAGE_SIZE_DEFAULT,
    catalogPages: 1,
    catalogCounts: null,
    catalogCapacity: null,
    catalogBackupPage: 1,
    catalogBackupSearch: '',
    catalogSearchTimer: null,
    catalogBackupSearchTimer: null,
    catalogLoading: false,
    catalogSyncing: false,
    catalogError: '',
    catalogOffline: false,
    catalogTotal: 0,
    catalogBackupStatus: null,
    catalogBackupError: '',
    catalogBackupLoading: false,
    catalogBackupOpen: false,
    /* Selected product image (uploaded as multipart together with the product
       on save): { previewUrl, uploadFile, uploadName, uploadType, originalFile,
         originalSize, optimizedSize, optimized, width, height, ... } */
    catalogPendingImage: null,
    catalogImageOptimizing: false,
    catalogExistingImageUrl: '',
    catalogImageSelectionSeq: 0,
    catalogCategories: [],
    catalogCategoryBusy: false,
    catalogCategoryRemoving: '',
    catalogCategoryPendingImage: null,
    catalogCategoryImageOptimizing: false,
    catalogCategoryImageTask: null,
    catalogCategoryImageSelectionSeq: 0,
    ordersSearchTimer: null,
    customersSearchTimer: null,
    ordersRowsSig: '',
    customersRowsSig: '',
    archiveRowsSig: '',
    archiveMonthOptionsCache: { version: -1, keys: [] },
    archiveSummaryCache: { key: '', summary: null },
    archiveRenderedKey: '',
    dataVersion: 0,
    lastFilterAt: 0,
  };
  const dom = {};
  const initialMarkup = {};
  let session = null;
  /* Catalog sync guards: one in-flight fetch + one single-flight sync
     promise, cancellable via AbortController. */
  let catalogFetchController = null;
  let catalogFetchInFlight = null;
  let syncPromise = null;
  let catalogSyncSeq = 0;
  let catalogReloadPending = false;
  /* Hard single-flight lock + 10s minimum gap for every non-manual sync.
     Manual refresh/retry clicks run outside the gap but never overlap syncPromise. */
  let lastCatalogSyncAt = 0;
  const CATALOG_NON_MANUAL_SYNC_GAP_MS = 10000;
  /* Render memoisation: identical catalog HTML is never re-written to the DOM,
     so background syncs update rows in place without flicker. */
  let catalogTableHtmlSig = '';
  let catalogChipsHtmlSig = '';
  /* Auto-refresh is opt-in for the current session only: any saved preference
     in localStorage is ignored, and the timer only starts on an explicit
     toggle click. */
  let autoRefreshOptIn = false;
  let autoRefreshTimer = null;

  const DOM_IDS = [
    'adminLogin', 'adminLoginForm', 'adminEmail', 'adminPassword', 'adminPwToggle',
    'adminLoginNote', 'adminLoginBtn', 'adminApp', 'adminSidebar', 'adminNavClose',
    'adminMenuBtn', 'adminSidebarBackdrop', 'navOrdersCount', 'navArchiveCount',
    'navCustomersCount', 'navCatalogCount', 'adminAvatar', 'adminUserName', 'adminUserEmail', 'adminSignOut',
    'adminViewKicker', 'adminViewTitle', 'adminLivePill', 'adminSyncMeta', 'adminAutoRefresh',
    'adminRefreshBtn', 'adminErrorBanner', 'adminErrorText', 'adminRetryBtn',
    'adminKpis', 'adminInsight', 'insightMonthNote', 'chartMonthly', 'chartTrend',
    'chartPayment', 'chartCategory', 'chartPipeline', 'categoryTotalNote', 'pipelineTotalNote',
    'monthlyTableWrap', 'monthlyTable', 'monthlyTbody', 'monthlyEmpty', 'monthlyTotalNote',
    'ordersSearch', 'ordersStatusFilters', 'ordersPaymentFilter', 'ordersTableWrap',
    'ordersTable', 'ordersTbody', 'ordersEmpty', 'ordersEmptyTitle', 'ordersEmptyCopy',
    'ordersFootNote', 'archiveKpis', 'archiveRangeNote', 'archiveMonthSelect',
    'archiveCategoryNote', 'archivePaymentNote', 'chartArchiveCategory', 'chartArchivePayment',
    'archiveRefreshBtn', 'archiveCount', 'archiveTableWrap', 'archiveTable', 'archiveTbody',
    'archiveEmpty', 'archiveEmptyTitle', 'archiveEmptyCopy', 'archiveFootNote', 'customersSearch',
    'customersCount', 'customersTableWrap', 'customersTbody', 'customersEmpty',
    'orderDrawer', 'orderDrawerBackdrop', 'orderDrawerPanel', 'orderDrawerClose',
    'orderDrawerKicker', 'orderDrawerTitle', 'orderDrawerNumber', 'orderDrawerBody',
    'adminToast',
    /* Catalog & Storefront Manager */
    'catalogProductsPanel',
    'catalogAddBtn', 'catalogBackupBtn', 'catalogProductDrawer', 'catalogProductDrawerBackdrop', 'catalogProductDrawerPanel', 'catalogProductDrawerClose', 'catalogProductDrawerCancel',
    'catalogProductForm', 'catalogProductId', 'catalogDrawerTitle', 'catalogDrawerMode',
    'catalogImageInput', 'catalogImageUrl', 'catalogImageUrlField', 'catalogImagePreview', 'catalogImagePreviewWrap',
    'catalogImageUploadZone', 'catalogImageStatus', 'catalogImageError', 'catalogImagePreviewMeta', 'catalogImageClearBtn',
    'catalogFormError', 'catalogFormSubmitBtn', 'catalogFormSubmitLabel',
    'catalogAddCategoryBtn', 'catalogCategoryDrawer', 'catalogCategoryDrawerBackdrop',
    'catalogCategoryDrawerPanel', 'catalogCategoryDrawerClose', 'catalogCategoryDrawerCancel',
    'catalogAddedCategoriesStrip', 'catalogAddedCategoriesList',
    'catalogCategoryAddBlock', 'catalogCategoryForm', 'catalogCategoryName', 'catalogCategoryHeadline',
    'catalogCategoryDescription', 'catalogCategorySubcategories', 'catalogCategoryImageInput',
    'catalogCategoryImageUploadZone', 'catalogCategoryImageStatus', 'catalogCategoryImageError',
    'catalogCategoryImagePreview', 'catalogCategoryImagePreviewWrap', 'catalogCategoryImagePreviewMeta',
    'catalogCategoryImageClearBtn', 'catalogCategoryFormError', 'catalogCategorySaveBtn', 'catalogCategorySaveLabel',
    'catalogProductName', 'catalogProductCategory', 'catalogProductSubcategory', 'catalogProductSeason', 'catalogProductPrice',
    'catalogProductComparePrice', 'catalogProductStock', 'catalogProductSizes', 'catalogProductDescription',
    'catalogProductNewIn', 'catalogProductIsActive', 'catalogProductSku',
    'catalogSearch', 'catalogCategoryFilter', 'catalogSeasonFilter', 'catalogCategoryChips',
    'catalogCapacityBanner', 'catalogCapacityTitle', 'catalogCapacityText', 'catalogCapacityMeter',
    'catalogPagination', 'catalogPageInfo', 'catalogPageSize', 'catalogPrevPage', 'catalogNextPage',
    'catalogProductsTable', 'catalogProductsTbody', 'catalogProductsEmpty',
    'catalogSnapshotsList', 'catalogSnapshotsEmpty',
    'catalogBackupSearch', 'catalogBackupPageInfo', 'catalogBackupPagination', 'catalogBackupPrev', 'catalogBackupNext',
    'catalogBackupDrawer', 'catalogBackupDrawerBackdrop', 'catalogBackupDrawerPanel', 'catalogBackupDrawerClose',
    'catalogBackupStatus', 'catalogBackupProducts', 'catalogRestoreLatestBtn',
  ];

  const MARKUP_KEYS = {
    kpis: 'adminKpis',
    insight: 'adminInsight',
    chartMonthly: 'chartMonthly',
    chartTrend: 'chartTrend',
    chartPayment: 'chartPayment',
    chartCategory: 'chartCategory',
    chartPipeline: 'chartPipeline',
    archiveKpis: 'archiveKpis',
    chartArchiveCategory: 'chartArchiveCategory',
    chartArchivePayment: 'chartArchivePayment',
  };

  /* ------------------------------------------------------------
     Formatting + safety helpers
     ------------------------------------------------------------ */
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);

  const NUM_FMT = new Intl.NumberFormat('en-US');
  const MONEY_FMT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const DATE_FMT = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const TIME_FMT = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  const MONTH_KEY_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: STORE_TIMEZONE, year: 'numeric', month: '2-digit' });
  const MONTH_LABEL_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'short', year: 'numeric' });
  const MONTH_LONG_FMT = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });

  const toNumber = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  };
  const money = (value) => MONEY_FMT.format(toNumber(value));
  const count = (value) => NUM_FMT.format(Math.round(toNumber(value)));
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const clampPct = (value) => Math.max(0, Math.min(100, Math.round(toNumber(value) * 10) / 10));
  const pctOf = (part, whole) => (whole > 0 ? clampPct((part / whole) * 100) : 0);
  const plural = (n, one, many) => (Math.abs(Number(n)) === 1 ? one : many);
  const moneyFine = (n) => `AED ${money(n)}`;

  const toDate = (value) => {
    if (!value) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const formatDate = (value) => {
    const d = toDate(value);
    return d ? DATE_FMT.format(d) : '—';
  };
  const formatTime = (value) => {
    const d = toDate(value);
    return d ? TIME_FMT.format(d) : '';
  };
  const formatDateTime = (value) => {
    const d = toDate(value);
    return d ? `${DATE_FMT.format(d)}, ${TIME_FMT.format(d)}` : '—';
  };
  const nowTime = () => {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  };

  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'F';
    return parts.slice(0, 2).map((p) => p.charAt(0).toUpperCase()).join('');
  }

  function safeImage(url) {
    const raw = String(url || '').trim();
    if (!raw || raw.length > 2048) return '';
    if (/[\u0000-\u001f"'<>]/.test(raw)) return '';
    if (/^(https?:\/\/|\/(?!\/)|\.{1,2}\/|[A-Za-z0-9_-]+\/)/i.test(raw)) return raw;
    if (/\.(png|jpe?g|webp|gif|avif|svg)(\?[^#\s]*)?$/i.test(raw)) return raw;
    return '';
  }

  const statusLabel = (status) => STATUS_LABELS[status] || 'Processing / Packed';
  const statusTone = (status) => STATUS_TONE[status] || 'processing';
  const nextStatus = (status) => {
    const idx = FULFILMENT_FLOW.indexOf(status);
    if (idx < 0 || idx >= FULFILMENT_FLOW.length - 1) return null;
    return FULFILMENT_FLOW[idx + 1];
  };
  const canArchiveStatus = (status) => ARCHIVABLE_STATUSES.includes(status);
  const paymentBadge = (badge) => (String(badge || '').toUpperCase() === 'ONLINE' ? 'ONLINE' : 'COD');
  const paymentWord = (value) => {
    const s = String(value || 'pending').replace(/_/g, ' ');
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Pending';
  };

  function etaDaysOf(order) {
    const n = Number(order && order.shipping_eta_days);
    return Number.isInteger(n) && n >= MIN_ETA_DAYS && n <= MAX_ETA_DAYS ? n : DEFAULT_ETA_DAYS;
  }

  function monthKeyOf(value) {
    const d = toDate(value);
    if (!d) return '';
    try {
      const parts = MONTH_KEY_FMT.formatToParts(d);
      const y = parts.find((p) => p.type === 'year');
      const m = parts.find((p) => p.type === 'month');
      return y && m ? `${y.value}-${m.value}` : '';
    } catch {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    }
  }

  function monthLabelFromKey(key) {
    const [y, m] = String(key || '').split('-').map(Number);
    if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return String(key || '—');
    try {
      return MONTH_LABEL_FMT.format(new Date(Date.UTC(y, m - 1, 15, 12, 0, 0)));
    } catch {
      return String(key || '—');
    }
  }

  /* ------------------------------------------------------------
     WhatsApp confirmation link helpers
     ------------------------------------------------------------ */
  const DIAL_CODES = {
    AE: '971', SA: '966', QA: '974', KW: '965', BH: '973', OM: '968',
    IN: '91', PK: '92', GB: '44', US: '1',
  };

  function countryCodeOf(country) {
    const c = String(country || '').trim().toLowerCase();
    if (!c) return 'AE';
    if (/(uae|united arab|emirates|\bae\b)/.test(c)) return 'AE';
    if (/(saudi|\bksa\b|\bsa\b)/.test(c)) return 'SA';
    if (/(qatar|\bqa\b)/.test(c)) return 'QA';
    if (/(kuwait|\bkw\b)/.test(c)) return 'KW';
    if (/(bahrain|\bbh\b)/.test(c)) return 'BH';
    if (/(oman|\bom\b)/.test(c)) return 'OM';
    if (/(india|\bin\b)/.test(c)) return 'IN';
    if (/(pakistan|\bpk\b)/.test(c)) return 'PK';
    if (/(united kingdom|britain|\buk\b|\bgb\b)/.test(c)) return 'GB';
    if (/(united states|\busa\b|\bus\b)/.test(c)) return 'US';
    return 'AE';
  }

  /* Returns digits only, in international format where possible. */
  function sanitizePhoneDigits(raw, country) {
    let digits = String(raw == null ? '' : raw).replace(/\D+/g, '');
    if (!digits) return '';
    if (digits.startsWith('00')) digits = digits.slice(2).replace(/^0+/, '');
    const cc = countryCodeOf(country);
    const code = DIAL_CODES[cc] || DIAL_CODES.AE;
    if (digits.startsWith(code) && digits.length >= code.length + 7) return digits;
    digits = digits.replace(/^0+/, '');
    if (!digits) return '';
    if (digits.length >= 8 && digits.length <= 10) return `${code}${digits}`;
    return digits;
  }

  function orderPhone(order) {
    if (!order || typeof order !== 'object') return { phone: '', country: '' };
    const addr = order.shipping_address && typeof order.shipping_address === 'object' ? order.shipping_address : {};
    return {
      phone: String(order.customer_phone || addr.phone || '').trim(),
      country: String(addr.country || '').trim(),
    };
  }

  function whatsappProductSummary(order) {
    const items = Array.isArray(order && order.items) ? order.items : [];
    const names = [];
    for (const it of items) {
      const n = String((it && it.product_name) || '').trim();
      if (n && !names.includes(n)) names.push(n);
    }
    if (!names.length) return 'your FAEE order';
    if (names.length === 1) return names[0];
    if (names.length === 2) return `${names[0]} and ${names[1]}`;
    return `${names[0]} and ${names.length - 1} more items`;
  }

  function buildWhatsAppMessage(order) {
    const name = String((order && order.customer_name) || '').trim() || 'FAEE Customer';
    const orderNo = String((order && order.order_number) || '').trim() || 'FAEE order';
    const days = etaDaysOf(order);
    const productText = whatsappProductSummary(order);
    return `Assalamu Alaikum / Hello ${name}, thank you for your order (${orderNo}) with FAEE! Your order for ${productText} has been confirmed and packed. It will be shipped within ${days} ${plural(days, 'day', 'days')}. Thank you for shopping with FAEE!`;
  }

  function whatsappLink(order) {
    const { phone, country } = orderPhone(order);
    const digits = sanitizePhoneDigits(phone, country);
    if (!order || !digits) return { href: '', digits: '', message: buildWhatsAppMessage(order || {}) };
    const message = buildWhatsAppMessage(order);
    return {
      href: `https://wa.me/${digits}?text=${encodeURIComponent(message)}`,
      digits,
      message,
    };
  }

  function statusBadge(status) {
    return `<span class="adm-badge is-${statusTone(status)}">${esc(statusLabel(status))}</span>`;
  }
  function payBadge(badge) {
    const b = paymentBadge(badge);
    return `<span class="adm-pay-badge ${b === 'ONLINE' ? 'is-online' : 'is-cod'}">${esc(b)}</span>`;
  }
  function momPill(value, extraClass = '') {
    if (value == null || value === '' || !Number.isFinite(Number(value))) return '';
    const v = Number(value);
    if (v > 0) return `<span class="adm-mom is-up${extraClass ? ` ${extraClass}` : ''}">▲ ${esc(String(Math.abs(v)))}%</span>`;
    if (v < 0) return `<span class="adm-mom is-down${extraClass ? ` ${extraClass}` : ''}">▼ ${esc(String(Math.abs(v)))}%</span>`;
    return `<span class="adm-mom is-flat${extraClass ? ` ${extraClass}` : ''}">● 0%</span>`;
  }

  const byId = (id) => document.getElementById(id);

  /* ------------------------------------------------------------
     API base discovery + fetch wrapper
     · An explicit window.FAEE_BACKEND_URL (or the legacy window override /
       faee-backend-url meta tag) is used as-is when configured.
     · Deployed origins (including *.vercel.app) otherwise always call
       same-origin /api/* directly so /api/admin/login hits the serverless
       proxy, which forwards to the server-side FAEE_BACKEND_URL backend.
     · Loopback pages (Express or a static Live Server) may use a remembered
       backend base or the published faee-port.json hint; no frontend port
       is ever hardcoded.
     ------------------------------------------------------------ */
  let resolvingBase = null;
  let apiBase = '';

  const stripBase = (value) => String(value || '').trim().replace(/\/+$/, '');

  function isLoopbackHostname(hostname) {
    const host = String(hostname || '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  }

  function sameOriginBase() {
    try {
      if (/^https?:$/i.test(window.location.protocol)) {
        const origin = window.location.origin;
        if (origin && origin !== 'null') return stripBase(origin);
      }
    } catch { /* no window.location access */ }
    return '';
  }

  function explicitBackendBase() {
    let raw = '';
    try { raw = typeof window.FAEE_BACKEND_URL === 'string' ? window.FAEE_BACKEND_URL : ''; } catch { raw = ''; }
    if (!raw) {
      try {
        const meta = document.querySelector('meta[name="faee-backend-url"]');
        if (meta) raw = String(meta.getAttribute('content') || '');
      } catch { raw = ''; }
    }
    if (!raw) {
      try { raw = String(window.FAEE_ADMIN_API_BASE || window.FAEE_API_BASE || ''); } catch { raw = ''; }
    }
    raw = stripBase(raw);
    if (!raw) return '';
    if (raw.startsWith('/') && !raw.startsWith('//')) {
      return stripBase(raw.replace(/\/api$/, ''));
    }
    try {
      const url = new URL(raw);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      let pathname = url.pathname.replace(/\/+$/, '');
      if (pathname === '/api') pathname = '';
      return stripBase(`${url.origin}${pathname}`);
    } catch { return ''; }
  }

  function storedBase() {
    try { return stripBase(localStorage.getItem(API_BASE_KEY) || ''); } catch { return ''; }
  }

  function isLoopbackBase(url) {
    try { return isLoopbackHostname(new URL(url).hostname); } catch { return false; }
  }

  function rememberBase(base) {
    apiBase = base;
    try { localStorage.setItem(API_BASE_KEY, base); } catch { /* private mode */ }
    return base;
  }

  function makeTimeoutError() {
    const failure = new Error('The FAEE server took too long to respond. Please try again.');
    failure.code = 'timeout';
    failure.status = 0;
    return failure;
  }

  function remainingMs(deadline) {
    if (!deadline) return Infinity;
    return deadline - Date.now();
  }

  function raceDeadline(promise, deadline) {
    const left = remainingMs(deadline);
    if (left <= 0) return Promise.reject(makeTimeoutError());
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(makeTimeoutError());
      }, left);
      promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(value);
        },
        (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  async function probeBase(base, deadline = Infinity) {
    const left = remainingMs(deadline);
    if (left <= 0) return false;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(2500, left));
    try {
      const res = await fetch(`${base}/api/health`, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
        headers: { accept: 'application/json' },
        signal: ctrl.signal,
      });
      if (!res || !res.ok) return false;
      const body = await res.json().catch(() => null);
      const service = body && String(body.service || '');
      return Boolean(body && (body.ok === true || body.status === 'success') && service.toUpperCase().includes('FAEE'));
    } catch { return false; }
    finally { clearTimeout(timer); }
  }

  async function readPortHint(origin, deadline = Infinity) {
    const left = remainingMs(deadline);
    if (left <= 0) return 0;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(1500, left));
    try {
      const res = await fetch(`${origin}/faee-port.json`, {
        method: 'GET',
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
        signal: ctrl.signal,
      });
      if (!res.ok) return 0;
      const body = await res.json().catch(() => null);
      const port = Number(body && body.port);
      return Number.isInteger(port) && port > 0 && port < 65536 ? port : 0;
    } catch { return 0; }
    finally { clearTimeout(timer); }
  }

  async function resolveBase(force = false, deadline = Infinity) {
    if (!force && apiBase) return apiBase;
    if (!force && resolvingBase) return resolvingBase;

    resolvingBase = (async () => {
      const tried = new Set();
      const expired = () => remainingMs(deadline) <= 0;
      const tryOne = async (raw) => {
        if (expired()) return '';
        const base = stripBase(raw);
        if (!base || tried.has(base)) return '';
        tried.add(base);
        return (await probeBase(base, deadline)) ? base : '';
      };

      const explicit = explicitBackendBase();
      if (explicit) return rememberBase(explicit);

      const same = sameOriginBase();
      let loopback = false;
      try { loopback = isLoopbackHostname(window.location.hostname); } catch { loopback = false; }

      /* Deployed sites (e.g. *.vercel.app) route /api/admin/* to the
         serverless proxy on their own origin. Do not require a health probe
         or a locally remembered backend before calling it. */
      if (same && !loopback) {
        return rememberBase(same);
      }

      let found = '';
      if (loopback) {
        const stored = storedBase();
        if (stored && stored !== same && isLoopbackBase(stored)) found = await tryOne(stored);
        /* The backend publishes its active port to /faee-port.json. Reading
           that hint first avoids probing /api/health on a static frontend
           port, which would log a noisy 404 in the browser console. */
        if (!found && same && !expired()) {
          const port = await readPortHint(same, deadline);
          if (port && !expired()) {
            const proto = window.location.protocol === 'https:' ? 'https:' : 'http:';
            found = await tryOne(`${proto}//${window.location.hostname}:${port}`);
          }
        }
        if (!found) found = await tryOne(same);
      }

      if (!found && same) found = await tryOne(same);
      return found ? rememberBase(found) : '';
    })();

    try { return await resolvingBase; } finally { resolvingBase = null; }
  }

  async function apiRequest(path, options = {}) {
    const {
      method = 'GET', body = null, auth = true, timeout = REQUEST_TIMEOUT_MS, signal = null,
      token: explicitToken = null,
    } = options;
    const budget = Number.isFinite(Number(timeout)) && Number(timeout) > 0 ? Number(timeout) : REQUEST_TIMEOUT_MS;
    const deadline = Date.now() + budget;

    let base = '';
    try {
      base = await raceDeadline(resolveBase(false, deadline), deadline);
    } catch (error) {
      apiBase = '';
      if (error && error.code) throw error;
      throw makeTimeoutError();
    }

    const left = remainingMs(deadline);
    if (left <= 0) {
      apiBase = '';
      throw makeTimeoutError();
    }
    if (!base) {
      const failure = new Error('Cannot reach the FAEE Admin API. Check that the backend is running or FAEE_BACKEND_URL is configured, then retry.');
      failure.code = 'network_error';
      failure.status = 0;
      throw failure;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), left);
    const externalAborted = () => Boolean(signal && signal.aborted);
    const onExternalAbort = () => { try { ctrl.abort(); } catch { /* ignore */ } };
    if (signal) {
      if (signal.aborted) onExternalAbort();
      else signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    };
    const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
    const headers = { accept: 'application/json' };
    if (body != null && !isFormData) headers['content-type'] = 'application/json';
    const activeToken = explicitToken || (session && session.token);
    if (auth && activeToken) headers.authorization = `Bearer ${activeToken}`;

    const same = sameOriginBase();
    const requestUrl = same && stripBase(base) === same ? path : `${base}${path}`;
    let res;
    try {
      res = await fetch(requestUrl, {
        method,
        mode: 'cors',
        cache: 'no-store',
        credentials: 'include',
        headers,
        /* FormData (multipart image upload) passes through untouched so the
           browser sets the multipart boundary itself. */
        body: body != null ? (isFormData ? body : JSON.stringify(body)) : undefined,
        signal: ctrl.signal,
      });
    } catch (error) {
      cleanup();
      const cancelled = externalAborted();
      if (!cancelled) apiBase = '';
      const aborted = Boolean(error && error.name === 'AbortError') || ctrl.signal.aborted;
      const failure = new Error(
        cancelled
          ? 'Request cancelled.'
          : aborted
            ? 'The FAEE server took too long to respond. Please try again.'
            : 'Cannot reach the FAEE server — check your connection or that the backend is available, then retry.',
      );
      failure.code = cancelled ? 'aborted' : aborted ? 'timeout' : 'network_error';
      failure.status = 0;
      throw failure;
    }

    let text = '';
    try {
      text = await res.text();
    } catch (error) {
      const cancelled = externalAborted();
      if (!cancelled) apiBase = '';
      const aborted = Boolean(error && error.name === 'AbortError') || ctrl.signal.aborted;
      const failure = new Error(
        cancelled
          ? 'Request cancelled.'
          : aborted
            ? 'The FAEE server took too long to respond. Please try again.'
            : 'The FAEE server closed the connection unexpectedly. Please retry.',
      );
      failure.code = cancelled ? 'aborted' : aborted ? 'timeout' : 'network_error';
      failure.status = 0;
      throw failure;
    } finally {
      cleanup();
    }

    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); } catch { payload = null; }
    }

    if (!res.ok) {
      /* Backend errors may carry message as a string or as { errors, message }. */
      const rawMessage = payload && (payload.message || payload.error);
      let messageText = '';
      if (typeof rawMessage === 'string') messageText = rawMessage;
      else if (rawMessage && typeof rawMessage === 'object') {
        if (typeof rawMessage.message === 'string') messageText = rawMessage.message;
        else if (Array.isArray(rawMessage.errors)) messageText = rawMessage.errors.join(' · ');
      }
      if (!messageText && payload && Array.isArray(payload.errors)) messageText = payload.errors.join(' · ');
      const failure = new Error(messageText || `Request failed with status ${res.status}.`);
      failure.status = res.status;
      failure.code = (payload && payload.code) || 'request_failed';
      failure.errors = (payload && payload.errors) || (rawMessage && rawMessage.errors) || null;
      throw failure;
    }
    return payload && typeof payload === 'object' ? payload : {};
  }

  /* ------------------------------------------------------------
     Admin session — strictly role: "admin" only. The real token/user is
     persisted in faee_admin_token + faee_admin_session and only restored
     after the backend confirms it via GET /api/admin/me.
     ------------------------------------------------------------ */
  const SESSION_AUTH_RE = /(?:^|[._-])(?:auth|token|session|jwt|cred|credential|credentials|remember|password|pass|login|admin)(?:[._-]|$)/i;
  const ADMIN_LEGACY_KEY_RE = /^(?:faee[._-]?admin|admin)[._-]?(?:auth|token|session|jwt|cred|credential|credentials|remember|password|pass|login|email|last[._-]?email|saved[._-]?email|default[._-]?email)(?:[._-]|$)/i;

  /* Only admin-scoped auth/login keys — the customer storefront token
     (faee_token / faee_user), the API base and the public catalog
     last-known-good cache are separate live state and are left untouched
     so storefront browsing keeps working normally. */
  function isAdminStorageKey(key) {
    if (!key) return false;
    if (ADMIN_LIVE_KEYS.has(key)) return false;
    if (key === SESSION_KEY || key === TOKEN_KEY || key === LEGACY_SESSION_KEY) return false;
    if (key === AUTO_KEY) return true;
    if (LEGACY_ADMIN_KEYS.includes(key)) return true;
    if (LEGACY_LOGIN_KEY_RE.test(key)) return true;
    if (key.startsWith(ADMIN_KEY_PREFIX) || /^faee[._-]?admin/i.test(key)) return true;
    return ADMIN_LEGACY_KEY_RE.test(key);
  }

  function purgeStorageKeys(storage, matchFn) {
    if (!storage) return;
    try {
      const stale = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (key && matchFn(key)) stale.push(key);
      }
      stale.forEach((key) => { try { storage.removeItem(key); } catch {} });
    } catch { /* restricted storage */ }
  }

  /* Auth is header-based (Bearer), but expire every accessible cookie so a
     legacy auth/session cookie can never keep the console open. */
  function clearAuthCookies() {
    try {
      const raw = String(document.cookie || '');
      if (!raw) return;
      const names = Array.from(new Set(
        raw.split(';').map((part) => part.trim().split('=')[0]).filter(Boolean),
      ));
      const dir = window.location.pathname.replace(/[^/]*$/, '') || '/';
      const paths = Array.from(new Set(['/', dir]));
      names.forEach((name) => {
        paths.forEach((path) => {
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=${path}`;
          document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=${path}; SameSite=Lax`;
        });
      });
    } catch { /* cookies unavailable (file:// / sandbox) */ }
  }

  function saveSession() {
    if (!session) return;
    const user = session.user && typeof session.user === 'object' ? session.user : null;
    if (!user || String(user.role || '').toLowerCase() !== 'admin') return;
    const token = typeof session.token === 'string' ? session.token.trim() : '';
    const cookieSession = !token && Boolean(session.cookieSession);
    if (!token && !cookieSession) return;
    const payload = {
      token,
      user,
      savedAt: new Date().toISOString(),
    };
    if (cookieSession) payload.cookieSession = true;
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch { /* private mode / quota */ }
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch { /* private mode */ }
  }

  function restorePersistedSession() {
    let parsed = null;
    try {
      const raw = localStorage.getItem(SESSION_KEY) || localStorage.getItem(LEGACY_SESSION_KEY);
      if (raw) parsed = JSON.parse(raw);
    } catch { parsed = null; }
    let storedToken = '';
    try { storedToken = localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || ''; } catch { storedToken = ''; }
    const token = String((parsed && parsed.token) || storedToken || '').trim();
    const cookieSession = !token && Boolean(parsed && parsed.cookieSession);
    if (!token && !cookieSession) return null;
    const parsedUser = parsed && parsed.user && typeof parsed.user === 'object' ? parsed.user : null;
    if (parsedUser && parsedUser.role && String(parsedUser.role).toLowerCase() !== 'admin') return null;
    const restored = {
      token,
      user: parsedUser ? { ...parsedUser, role: 'admin' } : { role: 'admin' },
    };
    if (cookieSession) restored.cookieSession = true;
    session = restored;
    return restored;
  }

  function clearSession(options = {}) {
    void options;
    if (session) {
      try { delete session.token; } catch { /* frozen object */ }
      try { delete session.user; } catch { /* frozen object */ }
    }
    session = null;
    try {
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(LEGACY_SESSION_KEY);
      localStorage.removeItem(AUTO_KEY);
    } catch { /* private mode */ }
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(LEGACY_SESSION_KEY);
    } catch { /* private mode */ }
    purgeStorageKeys(localStorage, isAdminStorageKey);
    purgeStorageKeys(sessionStorage, (key) => isAdminStorageKey(key) || SESSION_AUTH_RE.test(key));
    clearAuthCookies();
    /* Second pass through the shared autofill guard so credential-like
       keys are purged even if a new legacy key name appears. */
    const guard = window.FAEE_AUTH_GUARD;
    if (guard && typeof guard.purgeStorage === 'function') guard.purgeStorage();
  }
  function readAutoPref() {
    /* Hard stop: always off on load. Any saved `true` flag in localStorage is
       deliberately ignored — auto-refresh can only be enabled by an explicit
       toggle click during the current session. */
    return false;
  }
  function saveAutoPref() {
    /* Intentionally a no-op: auto-refresh is never persisted across sessions. */
  }

  const isAbortError = (error) => Boolean(error && (error.code === 'aborted' || error.name === 'AbortError'));

  function pauseAutoRefreshAfterFailure() {
    if (!state.autoRefresh) return;
    state.autoRefresh = false;
    autoRefreshOptIn = false;
    stopAutoTimer();
    saveAutoPref(false);
    if (dom.adminAutoRefresh) dom.adminAutoRefresh.checked = false;
    if (session) toast('Auto refresh paused after a failed request — turn it back on to resume polling.', true);
  }

  /* Polling never runs while a request is already in flight, a drawer/modal
     is open, or the tab is hidden. Manual refresh remains available. */
  function isPollingBlocked() {
    if (!session || !autoRefreshOptIn || !state.autoRefresh || document.hidden) return true;
    if (state.loading || state.catalogLoading || state.catalogSyncing || state.statusBusy || state.archiveBusy || state.deleteBusy || state.etaBusy) return true;
    if (state.ordersSearchTimer || state.customersSearchTimer || state.catalogSearchTimer || state.catalogBackupSearchTimer) return true;
    if (state.lastFilterAt && Date.now() - state.lastFilterAt < 1000) return true;
    const active = document.activeElement;
    if (active && active.matches && active.matches('input, select, textarea')) return true;
    if (document.body.classList.contains('adm-no-scroll')) return true;
    if (state.navOpen || state.activeOrderId || state.catalogBackupOpen || state.catalogEditing) return true;
    if (dom.orderDrawer && dom.orderDrawer.classList.contains('is-open')) return true;
    if (dom.catalogProductDrawer && dom.catalogProductDrawer.classList.contains('is-open')) return true;
    if (dom.catalogBackupDrawer && dom.catalogBackupDrawer.classList.contains('is-open')) return true;
    return false;
  }

  function cancelCatalogSync() {
    catalogSyncSeq += 1;
    if (catalogFetchController) {
      const ctrl = catalogFetchController;
      catalogFetchController = null;
      try { ctrl.abort(); } catch { /* ignore */ }
    }
    catalogFetchInFlight = null;
    syncPromise = null;
    catalogReloadPending = false;
    state.catalogLoading = false;
    state.catalogSyncing = false;
  }

  /* ------------------------------------------------------------
     Shell helpers — login hygiene, toast, navigation, scroll lock
     ------------------------------------------------------------ */
  function toast(message, isError = false) {
    const el = dom.adminToast;
    if (!el) return;
    el.textContent = String(message || '');
    el.classList.toggle('is-error', Boolean(isError));
    el.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3400);
  }

  function setLoginNote(message) {
    if (dom.adminLoginNote) dom.adminLoginNote.textContent = String(message || '');
  }

  function setLoginBusy(busy) {
    const btn = dom.adminLoginBtn;
    if (!btn) return;
    btn.disabled = Boolean(busy);
    btn.classList.toggle('is-busy', Boolean(busy));
    const label = btn.querySelector('.adm-btn-label');
    if (label) label.textContent = busy ? 'Verifying credentials…' : 'Sign in to Dashboard';
  }

  function resetPwToggle() {
    const input = dom.adminPassword;
    const toggle = dom.adminPwToggle;
    if (input) input.type = 'password';
    if (!toggle) return;
    toggle.classList.remove('is-showing');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.setAttribute('aria-label', 'Show password');
    toggle.title = 'Show password';
  }

  function togglePassword(event) {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    const input = dom.adminPassword;
    const toggle = dom.adminPwToggle;
    if (!input || !toggle) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.classList.toggle('is-showing', show);
    toggle.setAttribute('aria-pressed', show ? 'true' : 'false');
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    toggle.title = show ? 'Hide password' : 'Show password';
    input.focus({ preventScroll: true });
  }

  /* Login fields are explicitly emptied on load, pageshow (including
     e.persisted), focus, sign-out, tab/modal open and after a successful
     sign-in. JS never pre-fills from saved state, never auto-submits, and
     hands the fields to store/auth-guard.js when present so they are
     re-armed readonly with fresh rotating names and new-password
     autocomplete. */
  function clearLoginInputs(options = {}) {
    [dom.adminEmail, dom.adminPassword].forEach((input) => {
      if (!input) return;
      input.value = '';
      try { input.defaultValue = ''; } catch { /* readonly */ }
      input.removeAttribute('value');
    });
    resetPwToggle();
    const guard = window.FAEE_AUTH_GUARD;
    if (guard && typeof guard.clearFields === 'function') {
      guard.clearFields(dom.adminLogin || document, options);
    }
  }

  function applyUser(user) {
    const u = user && typeof user === 'object' ? user : {};
    const name = String(u.full_name || 'FAEE Admin').trim() || 'FAEE Admin';
    const email = String(u.email || '');
    if (dom.adminUserName) dom.adminUserName.textContent = name;
    if (dom.adminUserEmail) dom.adminUserEmail.textContent = email || '—';
    if (dom.adminAvatar) dom.adminAvatar.textContent = initials(name) || 'A';
  }

  function syncBodyScroll() {
    document.body.classList.toggle('adm-no-scroll', Boolean(state.activeOrderId) || Boolean(state.navOpen));
  }

  function openNav() {
    if (!dom.adminApp) return;
    state.navOpen = true;
    dom.adminApp.classList.add('is-nav-open');
    if (dom.adminSidebarBackdrop) dom.adminSidebarBackdrop.hidden = false;
    if (dom.adminMenuBtn) dom.adminMenuBtn.setAttribute('aria-expanded', 'true');
    syncBodyScroll();
  }
  function closeNav() {
    if (!dom.adminApp) return;
    state.navOpen = false;
    dom.adminApp.classList.remove('is-nav-open');
    if (dom.adminSidebarBackdrop) dom.adminSidebarBackdrop.hidden = true;
    if (dom.adminMenuBtn) dom.adminMenuBtn.setAttribute('aria-expanded', 'false');
    syncBodyScroll();
  }

  function parseHash() {
    const raw = String(window.location.hash || '').replace(/^#\/?/, '').toLowerCase();
    return VIEWS.includes(raw) ? raw : 'overview';
  }

  function setView(view, opts = {}) {
    const next = VIEWS.includes(view) ? view : 'overview';
    state.view = next;
    document.querySelectorAll('[data-view]').forEach((btn) => {
      const active = btn.getAttribute('data-view') === next;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-view-panel]').forEach((panel) => {
      panel.hidden = panel.getAttribute('data-view-panel') !== next;
    });
    const meta = VIEW_META[next];
    if (dom.adminViewKicker) dom.adminViewKicker.textContent = meta.kicker;
    if (dom.adminViewTitle) dom.adminViewTitle.textContent = meta.title;
    if (opts.hash !== false) {
      try { window.history.replaceState(null, '', `#${next}`); } catch { /* file:// */ }
    }
    closeNav();
    if (next === 'overview') {
      window.requestAnimationFrame(() => { if (state.view === 'overview') renderCharts(); });
    } else if (next === 'archive') {
      window.requestAnimationFrame(() => { if (state.view === 'archive') renderArchiveView(); });
    }
  }

  /* ------------------------------------------------------------
     Sync status + error banner
     ------------------------------------------------------------ */
  function setSyncState(kind) {
    const pill = dom.adminLivePill;
    const meta = dom.adminSyncMeta;
    if (pill) {
      pill.classList.toggle('is-syncing', kind === 'syncing');
      pill.classList.toggle('is-error', kind === 'error');
      const word = kind === 'syncing' ? 'Syncing'
        : kind === 'error' ? 'Offline'
          : kind === 'cached' ? 'Cached'
            : 'Live';
      pill.innerHTML = `<span class="adm-live-dot"></span>${word}`;
      pill.title = kind === 'error' ? 'Backend offline / unreachable'
        : kind === 'cached' ? 'Showing the last known good catalog' : word;
    }
    if (meta) {
      meta.classList.toggle('is-error', kind === 'error');
      if (kind === 'syncing') meta.textContent = 'Syncing live data…';
      else if (kind === 'error') meta.textContent = 'Backend offline / unreachable';
      else if (kind === 'cached') meta.textContent = `Cached ${nowTime()} — last known good catalog`;
      else meta.textContent = `Updated ${nowTime()}`;
    }
  }

  function showError(message) {
    if (dom.adminErrorText) dom.adminErrorText.textContent = String(message || 'Live data could not be loaded.');
    if (dom.adminErrorBanner) dom.adminErrorBanner.hidden = false;
  }
  function hideError() {
    if (dom.adminErrorBanner) dom.adminErrorBanner.hidden = true;
  }

  /* ------------------------------------------------------------
     KPI cards
     ------------------------------------------------------------ */
  function kpiCard({ label, icon, tone = '', value, sub, extra = '', valueClass = '' }) {
    return `<article class="adm-kpi">
      <div class="adm-kpi-top">
        <span class="adm-kpi-label">${esc(label)}</span>
        <span class="adm-kpi-icon ${tone}">${icon}</span>
      </div>
      <div class="adm-kpi-value ${valueClass}">${value}</div>
      ${sub ? `<p class="adm-kpi-sub">${sub}</p>` : ''}
      ${extra}
    </article>`;
  }

  function renderKpis(kpis) {
    if (!dom.adminKpis) return;
    const k = kpis && typeof kpis === 'object' ? kpis : {};
    const split = k.cod_vs_online && typeof k.cod_vs_online === 'object' ? k.cod_vs_online : {};
    const cod = split.cod && typeof split.cod === 'object' ? split.cod : { count: 0, amount: 0, pct: 0 };
    const online = split.online && typeof split.online === 'object' ? split.online : { count: 0, amount: 0, pct: 0 };

    const totalOrders = toNumber(k.total_orders);
    const cancelled = toNumber(k.cancelled);
    const activeOrders = Math.max(0, totalOrders - cancelled);
    const delivered = toNumber(k.delivered);
    const archivedOrders = toNumber(k.archived_orders);
    const archivedDelivered = toNumber(k.archived_delivered);
    const codCount = toNumber(cod.count);
    const onlineCount = toNumber(online.count);
    const codPct = clampPct(cod.pct);
    const onlinePct = clampPct(online.pct);
    const monthlyLabel = String(k.monthly_label || 'This month');
    const monthlyOrders = toNumber(k.monthly_orders);
    const monthlyArchived = toNumber(k.monthly_archived_orders);

    const splitBar = `<div class="adm-kpi-split" role="img" aria-label="COD ${codPct}% versus Online ${onlinePct}%">
      ${codPct > 0 ? `<span class="is-cod" style="width:${codPct}%"></span>` : ''}
      ${onlinePct > 0 ? `<span class="is-online" style="width:${onlinePct}%"></span>` : ''}
    </div>`;

    dom.adminKpis.innerHTML = [
      kpiCard({
        label: 'Total Revenue',
        icon: ICONS.revenue,
        tone: 'is-gold',
        value: `${esc(money(k.total_revenue))}<span class="adm-kpi-unit">AED</span>`,
        sub: `Live AED ${esc(money(k.live_revenue))} · Archived AED ${esc(money(k.archived_revenue))} · excludes cancelled`,
      }),
      kpiCard({
        label: 'Live Orders',
        icon: ICONS.orders,
        tone: 'is-blue',
        value: esc(count(k.live_orders)),
        sub: `${esc(count(k.pending_processing))} pending · ${esc(count(k.in_transit))} in transit`,
      }),
      kpiCard({
        label: 'Pending / Processing',
        icon: ICONS.pending,
        tone: 'is-violet',
        value: esc(count(k.pending_processing)),
        sub: 'Confirmed or being packed for dispatch',
      }),
      kpiCard({
        label: 'Archived / Done',
        icon: ICONS.archive,
        tone: 'is-gold',
        value: esc(count(archivedOrders)),
        sub: `AED ${esc(money(k.archived_revenue))} archived revenue · ${esc(count(archivedDelivered))} delivered`,
      }),
      kpiCard({
        label: 'Monthly Revenue',
        icon: ICONS.calendar,
        tone: 'is-green',
        value: `${esc(money(k.monthly_revenue))}<span class="adm-kpi-unit">AED</span>`,
        sub: `${esc(monthlyLabel)} · ${esc(count(monthlyOrders))} ${plural(monthlyOrders, 'order', 'orders')} · ${esc(count(monthlyArchived))} archived`,
      }),
      kpiCard({
        label: 'Delivered',
        icon: ICONS.delivered,
        tone: 'is-green',
        value: esc(count(delivered)),
        sub: `${esc(count(pctOf(delivered, totalOrders)))}% of ${esc(count(totalOrders))} ${plural(totalOrders, 'order', 'orders')} delivered`,
      }),
      kpiCard({
        label: 'Total Customers',
        icon: ICONS.customers,
        value: esc(count(k.total_customers)),
        sub: 'Registered FAEE customer accounts',
      }),
      kpiCard({
        label: 'COD vs Online',
        icon: ICONS.split,
        tone: 'is-gold',
        value: `${esc(count(codCount))}<span class="adm-kpi-unit">COD</span> · ${esc(count(onlineCount))}<span class="adm-kpi-unit">Online</span>`,
        sub: `COD AED ${esc(money(cod.amount))} · Online AED ${esc(money(online.amount))}`,
        extra: splitBar,
      }),
    ].join('');
  }

  /* ------------------------------------------------------------
     Automated monthly insight (best / slower product & category)
     ------------------------------------------------------------ */
  function insightTile({ cls, tag, name, meta, extra, title }) {
    return `<article class="adm-insight-tile ${cls}">
      <span class="adm-insight-tag">${esc(tag)}</span>
      <strong class="adm-insight-name"${title ? ` title="${esc(title)}"` : ''}>${esc(name)}</strong>
      <span class="adm-insight-meta">${esc(meta)}</span>
      ${extra ? `<span class="adm-insight-extra">${esc(extra)}</span>` : ''}
    </article>`;
  }

  function renderInsight(insight) {
    if (!dom.adminInsight) return;
    const ins = insight && typeof insight === 'object' ? insight : {};
    const hasData = toNumber(ins.order_count) > 0;
    if (dom.insightMonthNote) {
      dom.insightMonthNote.textContent = ins.month_label
        ? `${ins.month_label} · ${ins.is_current_month ? 'current month' : 'latest active month'}`
        : '';
    }

    const bp = ins.best_product && typeof ins.best_product === 'object' ? ins.best_product : null;
    const sp = ins.slow_product && typeof ins.slow_product === 'object' ? ins.slow_product : null;
    const bc = ins.best_category && typeof ins.best_category === 'object' ? ins.best_category : null;
    const sc = ins.slow_category && typeof ins.slow_category === 'object' ? ins.slow_category : null;
    const zeros = Array.isArray(ins.zero_categories) ? ins.zero_categories.filter(Boolean) : [];
    const bullets = Array.isArray(ins.bullets) ? ins.bullets.filter(Boolean) : [];
    const headline = String(ins.headline || 'Monthly performance, product leaders and category insights appear here as orders arrive.');

    let momChip = '';
    const dir = String(ins.mom_dir || 'flat');
    const prevLabel = String(ins.previous_month_label || 'last month');
    if (hasData && dir === 'up') {
      momChip = `<span class="adm-mom is-up">▲ ${esc(String(Math.abs(toNumber(ins.mom_pct))))}% vs ${esc(prevLabel)}</span>`;
    } else if (hasData && dir === 'down') {
      momChip = `<span class="adm-mom is-down">▼ ${esc(String(Math.abs(toNumber(ins.mom_pct))))}% vs ${esc(prevLabel)}</span>`;
    } else if (hasData && dir === 'new') {
      momChip = `<span class="adm-mom is-new">First revenue month</span>`;
    } else if (hasData && toNumber(ins.previous_revenue) > 0) {
      momChip = `<span class="adm-mom is-flat">Level with ${esc(prevLabel)}</span>`;
    }

    const zeroNames = zeros.map((z) => String((z && z.label) || '')).filter(Boolean);

    const tiles = [
      insightTile({
        cls: 'is-best',
        tag: 'Best Product',
        name: bp ? String(bp.name || 'FAEE Piece') : '—',
        meta: bp ? `${count(bp.units)} ${plural(toNumber(bp.units), 'piece', 'pieces')} · ${moneyFine(bp.revenue)}` : (hasData ? 'No product-level sales recorded' : 'No product sales yet'),
        extra: bp && bp.category_label ? String(bp.category_label) : '',
        title: bp ? String(bp.name || '') : '',
      }),
      insightTile({
        cls: 'is-slow',
        tag: 'Slower Product',
        name: sp ? String(sp.name || 'FAEE Piece') : (hasData && bp ? 'Only one product sold' : '—'),
        meta: sp ? `${count(sp.units)} ${plural(toNumber(sp.units), 'piece', 'pieces')} · ${moneyFine(sp.revenue)}` : (hasData && bp ? 'No slower mover to flag this month' : 'No product sales yet'),
        extra: sp && sp.category_label ? String(sp.category_label) : '',
        title: sp ? String(sp.name || '') : '',
      }),
      insightTile({
        cls: 'is-best',
        tag: 'Top Category',
        name: bc ? String(bc.label || 'Accessories') : '—',
        meta: bc ? `${count(bc.units)} ${plural(toNumber(bc.units), 'piece', 'pieces')} · ${esc(String(clampPct(bc.pct)))}% of month revenue` : (hasData ? 'No category sales recorded' : 'No category sales yet'),
        extra: bc ? moneyFine(bc.revenue) : '',
      }),
      insightTile({
        cls: 'is-slow',
        tag: 'Slower Category',
        name: sc ? String(sc.label || 'Accessories') : (zeroNames.length ? `${zeroNames.length} ${plural(zeroNames.length, 'category', 'categories')} with no sales` : (hasData ? 'All categories selling' : '—')),
        meta: sc
          ? `${count(sc.units)} ${plural(toNumber(sc.units), 'piece', 'pieces')} · ${moneyFine(sc.revenue)}`
          : (zeroNames.length
            ? `${zeroNames.slice(0, 3).join(', ')}${zeroNames.length > 3 ? ` +${zeroNames.length - 3} more` : ''}`
            : (hasData ? 'Every category recorded at least one sale' : 'No category sales yet')),
        extra: sc ? `${esc(String(clampPct(sc.pct)))}% of month revenue` : '',
      }),
    ].join('');

    const list = bullets.filter((b) => String(b) !== headline);
    dom.adminInsight.innerHTML = `<div class="adm-insight-lead">
        <p class="adm-insight-headline">${esc(headline)}</p>
        ${momChip}
      </div>
      <div class="adm-insight-tiles">${tiles}</div>
      ${list.length ? `<ul class="adm-insight-list">${list.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}`;
  }

  /* ------------------------------------------------------------
     Monthly ledger table (orders + revenue by month)
     ------------------------------------------------------------ */
  function renderMonthlyTable() {
    if (!dom.monthlyTbody || !state.overview) return;
    const rows = (Array.isArray(state.overview.monthly) ? state.overview.monthly : []).filter(Boolean);
    const currentKey = state.overview.kpis && state.overview.kpis.monthly_key ? String(state.overview.kpis.monthly_key) : '';
    const hasRows = rows.length > 0;
    if (dom.monthlyTableWrap) dom.monthlyTableWrap.hidden = !hasRows;
    if (dom.monthlyEmpty) dom.monthlyEmpty.hidden = hasRows;
    if (!hasRows) {
      dom.monthlyTbody.innerHTML = '';
      if (dom.monthlyTotalNote) dom.monthlyTotalNote.textContent = '';
      return;
    }

    const grandRevenue = rows.reduce((sum, r) => sum + toNumber(r.revenue), 0);
    const grandOrders = rows.reduce((sum, r) => sum + toNumber(r.orders), 0);
    if (dom.monthlyTotalNote) {
      dom.monthlyTotalNote.textContent = `${count(rows.length)} ${plural(rows.length, 'month', 'months')} · ${count(grandOrders)} ${plural(grandOrders, 'order', 'orders')} · AED ${money(grandRevenue)}`;
    }

    const ordered = rows.slice().reverse();
    dom.monthlyTbody.innerHTML = ordered.map((m) => {
      const key = String(m.month_key || '');
      const isCurrent = Boolean(key && key === currentKey);
      const orders = toNumber(m.orders);
      const liveOrders = toNumber(m.live_orders);
      const archOrders = toNumber(m.archived_orders);
      const cancelledOrders = toNumber(m.cancelled_orders);
      const revenue = toNumber(m.revenue);
      const share = clampPct(m.share_pct);
      const mom = m.mom_pct == null ? '' : momPill(m.mom_pct, 'adm-mom-inline');
      const label = String(m.label || monthLabelFromKey(key));
      const cancelledNote = cancelledOrders > 0 ? ` · ${count(cancelledOrders)} cancelled` : '';
      return `<tr data-month-row="${esc(key)}"${isCurrent ? ' class="is-current-month"' : ''}>
        <td>
          <span class="adm-month-name">${esc(label)}</span>${isCurrent ? '<span class="adm-tag-current">This month</span>' : ''}
          <span class="adm-cell-sub">${esc(m.short_label || key || '—')}</span>
        </td>
        <td>
          <span class="adm-money">${esc(count(orders))}</span>
          <span class="adm-cell-sub">${esc(count(liveOrders))} live · ${esc(count(archOrders))} archived${esc(cancelledNote)}</span>
        </td>
        <td>
          <span class="adm-money">${esc(money(revenue))}</span>
          ${mom ? `<span class="adm-cell-sub is-mom">${mom}</span>` : ''}
        </td>
        <td><span>${esc(money(m.aov))}</span></td>
        <td>
          <span class="adm-share" role="img" aria-label="${esc(String(share))}% of total revenue">
            <span class="adm-share-track"><span class="adm-share-fill" style="width:${share}%"></span></span>
            <span class="adm-share-pct">${esc(String(share))}%</span>
          </span>
        </td>
      </tr>`;
    }).join('');
  }

  /* ------------------------------------------------------------
     Charts — dependency-free SVG + HTML bars
     ------------------------------------------------------------ */
  const trimZero = (s) => String(s).replace(/\.0$/, '');
  function compactNumber(value) {
    const n = Math.max(0, toNumber(value));
    if (n >= 1000000) return `${trimZero((n / 1000000).toFixed(n >= 10000000 ? 0 : 1))}M`;
    if (n >= 1000) return `${trimZero((n / 1000).toFixed(n >= 10000 ? 0 : 1))}k`;
    return String(Math.round(n));
  }
  function niceCeil(value) {
    const v = toNumber(value);
    if (v <= 0) return 1;
    const exp = Math.floor(Math.log10(v));
    const base = Math.pow(10, exp);
    const f = v / base;
    const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return nf * base;
  }

  /* Shared x-axis label thinning for SVG charts. */
  function axisLabelIndexes(n, plotW, minGap = 62) {
    const maxLabels = Math.max(2, Math.floor(plotW / minGap));
    const step = Math.max(1, Math.ceil(n / maxLabels));
    const idxs = [];
    for (let i = 0; i < n; i += step) idxs.push(i);
    if (n > 0 && idxs[idxs.length - 1] !== n - 1) {
      if (idxs.length > 1 && n - 1 - idxs[idxs.length - 1] < step * 0.6) idxs.pop();
      idxs.push(n - 1);
    }
    return idxs;
  }

  function renderMonthlyChart() {
    const host = dom.chartMonthly;
    if (!host || !state.overview) return;
    if (!host.clientWidth && state.view !== 'overview') return;
    const rows = (Array.isArray(state.overview.monthly) ? state.overview.monthly : []).filter(Boolean);
    if (!rows.length) {
      host.innerHTML = '<div class="adm-chart-empty">No monthly summary yet — month-by-month revenue and orders appear here as orders arrive.</div>';
      return;
    }

    const W = Math.max(300, Math.round(host.clientWidth || 760));
    const H = W < 560 ? 250 : 296;
    const padL = 54;
    const padR = 42;
    const padT = 18;
    const padB = 38;
    const plotW = Math.max(60, W - padL - padR);
    const plotH = Math.max(60, H - padT - padB);
    const baseY = padT + plotH;
    const n = rows.length;
    const slot = plotW / n;
    const barW = Math.max(8, Math.min(46, slot * 0.5));

    const live = rows.map((r) => Math.max(0, toNumber(r.live_revenue)));
    const arch = rows.map((r) => Math.max(0, toNumber(r.archived_revenue)));
    const totals = rows.map((r, i) => Math.max(live[i] + arch[i], Math.max(0, toNumber(r.revenue))));
    const ords = rows.map((r) => Math.max(0, toNumber(r.orders)));
    const maxR = niceCeil(Math.max(...totals, 0));
    const maxO = Math.max(4, Math.ceil(Math.max(...ords, 0) / 4) * 4);

    const grid = [];
    for (let i = 0; i <= 4; i += 1) {
      const y = padT + (plotH * i) / 4;
      grid.push(`<line class="adm-grid-line" x1="${padL}" y1="${y.toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${y.toFixed(1)}"></line>`);
      grid.push(`<text class="adm-axis-text is-rev" x="${padL - 9}" y="${(y + 3.5).toFixed(1)}">${esc(compactNumber(maxR * (1 - i / 4)))}</text>`);
      grid.push(`<text class="adm-axis-text is-ord" x="${(padL + plotW + 9).toFixed(1)}" y="${(y + 3.5).toFixed(1)}">${esc(String(Math.round(maxO * (1 - i / 4))))}</text>`);
    }

    const bars = [];
    const dots = [];
    const points = [];
    for (let i = 0; i < n; i += 1) {
      const cx = padL + slot * (i + 0.5);
      const label = String(rows[i].label || monthLabelFromKey(rows[i].month_key) || '');
      const liveH = live[i] > 0 ? Math.max(1.5, Math.min(plotH, (live[i] / maxR) * plotH)) : 0;
      const archH = arch[i] > 0 ? Math.max(1.5, (arch[i] / maxR) * plotH) : 0;
      const tip = `${label} · Live AED ${money(live[i])} · Archived AED ${money(arch[i])} · ${count(ords[i])} ${plural(ords[i], 'order', 'orders')}`;
      let cursor = baseY;
      if (liveH > 0) {
        const h = Math.max(1, Math.min(liveH, cursor - padT));
        bars.push(`<rect class="adm-bar-live" x="${(cx - barW / 2).toFixed(1)}" y="${(cursor - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"><title>${esc(tip)}</title></rect>`);
        cursor -= h;
      }
      if (archH > 0) {
        const h = Math.max(1, Math.min(archH, cursor - padT));
        if (h > 0) {
          bars.push(`<rect class="adm-bar-arch" x="${(cx - barW / 2).toFixed(1)}" y="${(cursor - h).toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"><title>${esc(tip)}</title></rect>`);
          cursor -= h;
        }
      }
      const oy = baseY - (ords[i] / maxO) * plotH;
      points.push(`${cx.toFixed(1)},${oy.toFixed(1)}`);
      dots.push(`<circle class="adm-ord-dot" cx="${cx.toFixed(1)}" cy="${oy.toFixed(1)}" r="${n > 24 ? '3' : '3.8'}"><title>${esc(label)} · ${esc(count(ords[i]))} ${plural(ords[i], 'order', 'orders')}</title></circle>`);
    }

    const xLabels = [];
    for (const i of axisLabelIndexes(n, plotW, 60)) {
      const cx = padL + slot * (i + 0.5);
      xLabels.push(`<text class="adm-x-label" x="${cx.toFixed(1)}" y="${(baseY + 21).toFixed(1)}">${esc(String(rows[i].short_label || rows[i].label || ''))}</text>`);
    }

    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Monthly revenue (live and archived) and orders">
      <defs>
        <linearGradient id="admMonthlyLiveGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#EBD58E"></stop>
          <stop offset="100%" stop-color="#D4AF37"></stop>
        </linearGradient>
        <linearGradient id="admMonthlyArchGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#8C2F2F"></stop>
          <stop offset="100%" stop-color="#3A0B0B"></stop>
        </linearGradient>
      </defs>
      ${grid.join('')}
      ${bars.join('')}
      <line class="adm-base-line" x1="${padL}" y1="${baseY.toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${baseY.toFixed(1)}"></line>
      <path class="adm-ord-line" d="M${points.join(' L')}"></path>
      ${dots.join('')}
      ${xLabels.join('')}
    </svg>`;
  }

  function renderTrendChart() {
    const host = dom.chartTrend;
    if (!host || !state.overview) return;
    if (!host.clientWidth && state.view !== 'overview') return;
    const rows = (Array.isArray(state.overview.revenue_trend) ? state.overview.revenue_trend : []).filter(Boolean);
    if (!rows.length) {
      host.innerHTML = '<div class="adm-chart-empty">No revenue history yet — the trend appears here as live orders arrive.</div>';
      return;
    }

    const W = Math.max(300, Math.round(host.clientWidth || 660));
    const H = W < 520 ? 232 : 272;
    const padL = 56;
    const padR = 44;
    const padT = 16;
    const padB = 34;
    const plotW = Math.max(60, W - padL - padR);
    const plotH = Math.max(60, H - padT - padB);
    const baseY = padT + plotH;
    const n = rows.length;
    const slot = plotW / n;
    const barW = Math.max(3, Math.min(30, slot * 0.46));

    const revs = rows.map((r) => Math.max(0, toNumber(r.revenue)));
    const ords = rows.map((r) => Math.max(0, toNumber(r.orders)));
    const maxR = niceCeil(Math.max(...revs, 0));
    const maxORaw = Math.max(...ords, 0);
    const maxO = Math.max(4, Math.ceil(maxORaw / 4) * 4);

    const grid = [];
    for (let i = 0; i <= 4; i += 1) {
      const y = padT + (plotH * i) / 4;
      grid.push(`<line class="adm-grid-line" x1="${padL}" y1="${y.toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${y.toFixed(1)}"></line>`);
      grid.push(`<text class="adm-axis-text is-rev" x="${padL - 9}" y="${(y + 3.5).toFixed(1)}">${esc(compactNumber(maxR * (1 - i / 4)))}</text>`);
      grid.push(`<text class="adm-axis-text is-ord" x="${(padL + plotW + 9).toFixed(1)}" y="${(y + 3.5).toFixed(1)}">${esc(String(Math.round(maxO * (1 - i / 4))))}</text>`);
    }

    const bars = [];
    const dots = [];
    const points = [];
    for (let i = 0; i < n; i += 1) {
      const cx = padL + slot * (i + 0.5);
      const label = String(rows[i].label || '');
      const revH = revs[i] > 0 ? Math.max(2, (revs[i] / maxR) * plotH) : 0;
      if (revH > 0) {
        bars.push(`<rect class="adm-bar" x="${(cx - barW / 2).toFixed(1)}" y="${(baseY - revH).toFixed(1)}" width="${barW.toFixed(1)}" height="${revH.toFixed(1)}" rx="${Math.min(4, barW / 2).toFixed(1)}"><title>${esc(label)} · AED ${esc(money(revs[i]))} revenue</title></rect>`);
      }
      const oy = baseY - (ords[i] / maxO) * plotH;
      points.push(`${cx.toFixed(1)},${oy.toFixed(1)}`);
      dots.push(`<circle class="adm-ord-dot" cx="${cx.toFixed(1)}" cy="${oy.toFixed(1)}" r="${n > 36 ? '2.4' : '3.6'}"><title>${esc(label)} · ${esc(count(ords[i]))} ${ords[i] === 1 ? 'order' : 'orders'}</title></circle>`);
    }

    const xLabels = [];
    for (const i of axisLabelIndexes(n, plotW, 62)) {
      const cx = padL + slot * (i + 0.5);
      xLabels.push(`<text class="adm-x-label" x="${cx.toFixed(1)}" y="${(baseY + 21).toFixed(1)}">${esc(String(rows[i].label || ''))}</text>`);
    }

    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Revenue and orders trend over time">
      <defs>
        <linearGradient id="admGoldGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#D4AF37"></stop>
          <stop offset="100%" stop-color="#EBD58E"></stop>
        </linearGradient>
      </defs>
      ${grid.join('')}
      ${bars.join('')}
      <line class="adm-base-line" x1="${padL}" y1="${baseY.toFixed(1)}" x2="${(padL + plotW).toFixed(1)}" y2="${baseY.toFixed(1)}"></line>
      <path class="adm-ord-line" d="M${points.join(' L')}"></path>
      ${dots.join('')}
      ${xLabels.join('')}
    </svg>`;
  }

  function renderPaymentChart() {
    const host = dom.chartPayment;
    if (!host || !state.overview) return;
    const split = state.overview.payment_split && typeof state.overview.payment_split === 'object' ? state.overview.payment_split : {};
    const cod = split.cod && typeof split.cod === 'object' ? split.cod : { count: 0, amount: 0, pct: 0 };
    const online = split.online && typeof split.online === 'object' ? split.online : { count: 0, amount: 0, pct: 0 };
    const codCount = Math.max(0, toNumber(cod.count));
    const onlineCount = Math.max(0, toNumber(online.count));
    const total = Math.max(0, toNumber(split.total_orders)) || codCount + onlineCount;

    if (!total) {
      host.innerHTML = '<div class="adm-chart-empty">No payments recorded yet — COD and online orders will appear here.</div>';
      return;
    }

    const codPct = codCount > 0 ? pctOf(codCount, total) : 0;
    const onlinePct = onlineCount > 0 ? pctOf(onlineCount, total) : 0;
    const C = 2 * Math.PI * 42;
    const both = codCount > 0 && onlineCount > 0;
    const gap = both ? 2.4 : 0;
    let offset = 0;
    const segs = [];
    const addSeg = (n, color, title) => {
      if (n <= 0) return;
      const len = C * (n / total);
      const dash = Math.max(0.5, len - gap);
      segs.push(`<circle class="adm-donut-seg" cx="60" cy="60" r="42" fill="none" stroke="${color}" stroke-width="18" stroke-dasharray="${dash.toFixed(2)} ${C.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 60 60)"><title>${esc(title)}</title></circle>`);
      offset += len;
    };
    addSeg(codCount, '#D4AF37', `Cash on Delivery (COD): ${count(codCount)} ${codCount === 1 ? 'order' : 'orders'}`);
    addSeg(onlineCount, '#3A0B0B', `Online payment: ${count(onlineCount)} ${onlineCount === 1 ? 'order' : 'orders'}`);

    const payRow = (meterCls, dotCls, name, n, amount, pct) => `<div class="adm-pay-row">
        <span class="adm-pay-name"><i class="adm-dot ${dotCls}"></i>${esc(name)}</span>
        <span class="adm-pay-num">${esc(count(n))} · ${esc(String(pct))}%</span>
        <span class="adm-pay-sub"><span>AED ${esc(money(amount))}</span><span>${esc(count(n))} ${n === 1 ? 'order' : 'orders'}</span></span>
        <span class="adm-pay-meter" aria-hidden="true"><span class="${meterCls}" style="width:${pct}%"></span></span>
      </div>`;

    host.innerHTML = `<div class="adm-pay">
      <div class="adm-donut-wrap">
        <svg class="adm-donut" viewBox="0 0 120 120" role="img" aria-label="Payment split: ${esc(count(codCount))} COD and ${esc(count(onlineCount))} online orders">
          <circle cx="60" cy="60" r="42" fill="none" stroke="#F1ECE4" stroke-width="18"></circle>
          ${segs.join('')}
          <text class="adm-donut-value" x="60" y="58" text-anchor="middle">${esc(count(total))}</text>
          <text class="adm-donut-cap" x="60" y="75" text-anchor="middle">ORDERS</text>
        </svg>
      </div>
      <div class="adm-pay-legend">
        ${payRow('is-cod', 'adm-dot-gold', 'Cash on Delivery (COD)', codCount, cod.amount, codPct)}
        ${payRow('is-online', 'adm-dot-burg', 'Online Payment', onlineCount, online.amount, onlinePct)}
      </div>
    </div>`;
  }

  function renderCategoryChart() {
    const host = dom.chartCategory;
    if (!host || !state.overview) return;
    const rows = (Array.isArray(state.overview.category_split) ? state.overview.category_split : []).filter(Boolean);
    const totalUnits = rows.reduce((sum, r) => sum + toNumber(r.units), 0);
    if (dom.categoryTotalNote) {
      dom.categoryTotalNote.textContent = totalUnits > 0
        ? `${count(totalUnits)} ${totalUnits === 1 ? 'piece' : 'pieces'} sold`
        : 'No pieces sold yet';
    }
    if (!rows.length) {
      host.innerHTML = '<p class="adm-bars-empty">No category sales yet.</p>';
      return;
    }
    const maxUnits = Math.max(...rows.map((r) => toNumber(r.units)), 0);
    host.innerHTML = `<div class="adm-bars">${rows.map((r) => {
      const units = toNumber(r.units);
      const width = maxUnits > 0 ? Math.max(0, Math.min(100, (units / maxUnits) * 100)) : 0;
      const label = r.label || 'Accessories';
      return `<div class="adm-bar-row">
        <span class="adm-bar-label">${esc(label)}</span>
        <span class="adm-bar-track"><span class="adm-bar-fill" style="width:${width.toFixed(1)}%"></span></span>
        <span class="adm-bar-value">${esc(count(units))}<small>· ${esc(String(clampPct(r.pct)))}%</small></span>
      </div>`;
    }).join('')}</div>`;
  }

  function renderPipelineChart() {
    const host = dom.chartPipeline;
    if (!host || !state.overview) return;
    const rows = (Array.isArray(state.overview.status_pipeline) ? state.overview.status_pipeline : []).filter(Boolean);
    const sorted = rows.slice().sort((a, b) => ORDER_STATUSES.indexOf(a.status) - ORDER_STATUSES.indexOf(b.status));
    const total = sorted.reduce((sum, r) => sum + toNumber(r.count), 0);
    if (dom.pipelineTotalNote) {
      dom.pipelineTotalNote.textContent = `${count(total)} ${total === 1 ? 'order' : 'orders'} total`;
    }
    if (!sorted.length) {
      host.innerHTML = '<p class="adm-bars-empty">No status data yet.</p>';
      return;
    }
    const maxCount = Math.max(...sorted.map((r) => toNumber(r.count)), 0);
    const segs = sorted.filter((r) => toNumber(r.count) > 0).map((r) => {
      const share = total > 0 ? (toNumber(r.count) / total) * 100 : 0;
      return `<span class="adm-pipe-seg is-${statusTone(r.status)}" style="width:${share.toFixed(2)}%" title="${esc(statusLabel(r.status))}: ${esc(count(r.count))}"></span>`;
    }).join('');

    host.innerHTML = `<div class="adm-pipe-stack" role="img" aria-label="Order status distribution">${segs}</div>
      <div class="adm-bars">${sorted.map((r) => {
        const n = toNumber(r.count);
        const width = maxCount > 0 ? Math.max(0, Math.min(100, (n / maxCount) * 100)) : 0;
        const tone = statusTone(r.status);
        const color = STATUS_COLORS[r.status] || '#8C2F2F';
        return `<div class="adm-bar-row">
          <span class="adm-bar-label is-with-dot"><i class="adm-bar-dot" style="background:${color}"></i>${esc(statusLabel(r.status))}</span>
          <span class="adm-bar-track"><span class="adm-bar-fill is-${tone}" style="width:${width.toFixed(1)}%"></span></span>
          <span class="adm-bar-value">${esc(count(n))}<small>· ${esc(String(clampPct(r.pct)))}%</small></span>
        </div>`;
      }).join('')}</div>`;
  }

  function renderCharts() {
    if (!state.overview) return;
    renderMonthlyChart();
    renderTrendChart();
    renderPaymentChart();
    renderCategoryChart();
    renderPipelineChart();
  }

  function renderOverview() {
    if (!state.overview) return;
    renderKpis(state.overview.kpis || {});
    renderInsight(state.overview.insight || {});
    renderMonthlyTable();
    renderCharts();
  }

  /* ------------------------------------------------------------
     Live Orders — filters, table, ETA, WhatsApp, quick actions
     ------------------------------------------------------------ */
  function orderSearchHaystack(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    return [
      order.order_number,
      order.customer_name,
      order.customer_email,
      order.customer_phone,
      order.payment_badge,
      statusLabel(order.order_status),
      ...items.map((it) => `${it.product_name || ''} ${it.category_label || ''}`),
    ].filter(Boolean).join(' ').toLowerCase();
  }

  function filteredOrders() {
    const q = String(state.ordersSearch || '').trim().toLowerCase();
    return state.orders.filter((order) => {
      if (!order || order.archived) return false;
      if (state.ordersStatus !== 'all' && order.order_status !== state.ordersStatus) return false;
      if ((state.ordersPayment === 'COD' || state.ordersPayment === 'ONLINE') && order.payment_badge !== state.ordersPayment) return false;
      if (!q) return true;
      return orderSearchHaystack(order).includes(q);
    });
  }

  function detailsButton(order) {
    const num = String(order.order_number || 'order');
    return `<button class="adm-row-btn is-icon" type="button" data-order-open="${esc(order.id)}" title="View details for ${esc(num)}" aria-label="View details for ${esc(num)}">${ICONS.details}</button>`;
  }

  function whatsappActionHtml(order, { compact = true } = {}) {
    const wa = whatsappLink(order);
    const label = compact ? '<span>WhatsApp</span>' : '<span>Send WhatsApp confirmation</span>';
    if (!wa.href) {
      return `<span class="adm-row-btn is-whatsapp is-disabled" aria-disabled="true" title="No phone number on file">${WA_ICON}${compact ? '<span>WhatsApp</span>' : '<span>No phone on file</span>'}</span>`;
    }
    return `<a class="adm-row-btn is-whatsapp" href="${esc(wa.href)}" target="_blank" rel="noopener noreferrer" title="Send WhatsApp confirmation to ${esc(order.customer_name || 'customer')} (opens WhatsApp with a ready message)" aria-label="Send WhatsApp confirmation for ${esc(order.order_number)}">${WA_ICON}${label}</a>`;
  }

  function etaEditorCellHtml(order) {
    const eta = etaDaysOf(order);
    const saving = Boolean(state.etaBusy && state.etaBusy.orderId === order.id);
    return `<div class="adm-eta${saving ? ' is-saving' : ''}">
      <span class="adm-eta-field">
        <input class="adm-eta-input" type="number" inputmode="numeric" min="${MIN_ETA_DAYS}" max="${MAX_ETA_DAYS}" step="1" value="${eta}" data-eta-input="${esc(order.id)}" aria-label="Shipping ETA in days for ${esc(order.order_number)}" title="Edit shipping ETA (${MIN_ETA_DAYS}–${MAX_ETA_DAYS} days)" />
        <span class="adm-eta-unit">${plural(eta, 'day', 'days')}</span>
      </span>
      <span class="adm-eta-meta">${saving ? 'Saving…' : `Ships by ${esc(formatDate(order.estimated_ship_date))}`}</span>
    </div>`;
  }

  function orderRowHtml(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const names = items.map((it) => it.product_name).filter(Boolean);
    const first = names[0] || 'FAEE Piece';
    const more = Math.max(0, items.length - 1);
    const next = nextStatus(order.order_status);
    const busy = Boolean(state.statusBusy && state.statusBusy.orderId === order.id);
    const pendingThis = busy && state.statusBusy.status === next;
    const archBusy = Boolean(state.archiveBusy && state.archiveBusy.orderId === order.id);
    const archiving = archBusy && state.archiveBusy.archived === true;
    const qty = toNumber(order.item_count);
    const badge = paymentBadge(order.payment_badge);

    const advanceBtn = next
      ? `<button class="adm-row-btn is-advance" type="button" data-quick-advance="${esc(order.id)}" data-next-status="${next}" ${busy || archBusy ? 'disabled' : ''} title="Advance to ${esc(statusLabel(next))}" aria-label="Advance ${esc(order.order_number)} to ${esc(statusLabel(next))}">${pendingThis ? 'Saving…' : `→ ${esc(statusLabel(next))}`}</button>`
      : '';

    const archiveBtn = canArchiveStatus(order.order_status)
      ? `<button class="adm-row-btn is-history${archiving ? ' is-busy' : ''}" type="button" data-archive-toggle="${esc(order.id)}" data-archive-next="1" ${archBusy || busy ? 'disabled' : ''} title="Delete from Live Orders — move ${esc(order.order_number)} to History (permanent delete later from History)" aria-label="Move ${esc(order.order_number)} to History">${archiving ? '<span class="adm-row-spinner" aria-hidden="true"></span>' : ICONS.trash}</button>`
      : '';

    return `<tr data-order-row="${esc(order.id)}">
      <td>
        <button class="adm-order-link" type="button" data-order-open="${esc(order.id)}" aria-label="Open order ${esc(order.order_number)}">${esc(order.order_number)}</button>
        <span class="adm-cell-sub">${qty > 0 ? `${esc(count(qty))} ${qty === 1 ? 'piece' : 'pieces'}` : '—'}</span>
      </td>
      <td>
        <div class="adm-cust">
          <span class="adm-cust-avatar" aria-hidden="true">${esc(initials(order.customer_name))}</span>
          <span class="adm-cust-meta">
            <span class="adm-cust-name" title="${esc(order.customer_name || 'FAEE Customer')}">${esc(order.customer_name || 'FAEE Customer')}</span>
            <span class="adm-cust-email">${esc(order.customer_email || '—')}</span>
          </span>
        </div>
      </td>
      <td>
        <span class="adm-date-main">${esc(formatDate(order.placed_at))}</span>
        <span class="adm-cell-sub">${esc(formatTime(order.placed_at) || '—')}</span>
      </td>
      <td>
        <span class="adm-prod-name" title="${esc(names.join(', ') || first)}">${esc(first)}</span>
        ${more > 0 ? `<span class="adm-prod-more">+${esc(String(more))} more ${more === 1 ? 'item' : 'items'}</span>` : ''}
      </td>
      <td>
        <span class="adm-money">${esc(money(order.total_amount))}</span>
        <span class="adm-cell-sub">${esc(order.currency || 'AED')}</span>
      </td>
      <td>
        ${payBadge(badge)}
        <span class="adm-cell-sub">${esc(paymentWord(order.payment_status))}</span>
      </td>
      <td>${statusBadge(order.order_status)}</td>
      <td>${etaEditorCellHtml(order)}</td>
      <td>
        <div class="adm-row-actions">
          ${whatsappActionHtml(order)}
          ${advanceBtn}
          ${archiveBtn}
          ${detailsButton(order)}
        </div>
      </td>
    </tr>`;
  }

  function setTbodyRows(tbody, html) {
    if (!tbody) return;
    const holder = document.createElement('tbody');
    holder.innerHTML = html || '';
    const fragment = document.createDocumentFragment();
    while (holder.firstChild) fragment.appendChild(holder.firstChild);
    tbody.replaceChildren(fragment);
  }

  function bumpDataVersion() {
    state.dataVersion = (state.dataVersion || 0) + 1;
    state.archiveSummaryCache = { key: '', summary: null };
    state.archiveMonthOptionsCache = { version: -1, keys: [] };
    state.archiveRenderedKey = '';
  }

  function refreshOrderViews() {
    renderNavCounts();
    renderOrders();
    if (state.view === 'archive') renderArchiveView();
    if (state.activeOrderId) renderOpenDrawer();
  }

  function renderOrders() {
    if (!dom.ordersTbody) return;
    if (!ORDER_STATUSES.includes(state.ordersStatus)) state.ordersStatus = 'all';

    if (dom.ordersStatusFilters) {
      const counts = { all: state.orders.length };
      ORDER_STATUSES.forEach((status) => {
        counts[status] = state.orders.filter((o) => o && !o.archived && o.order_status === status).length;
      });
      const chips = [{ key: 'all', label: 'All' }, ...ORDER_STATUSES.map((status) => ({ key: status, label: statusLabel(status) }))];
      const sig = JSON.stringify([state.ordersStatus, counts]);
      if (sig !== state.ordersFilterSig) {
        state.ordersFilterSig = sig;
        dom.ordersStatusFilters.innerHTML = chips.map((chip) => {
          const active = state.ordersStatus === chip.key;
          return `<button class="adm-chip${active ? ' is-active' : ''}" type="button" data-status-filter="${chip.key}" aria-pressed="${active}">${esc(chip.label)} <span class="adm-chip-count">${esc(count(counts[chip.key]))}</span></button>`;
        }).join('');
      }
    }

    const visible = filteredOrders();
    if (!isEditingEtaIn(dom.ordersTbody)) {
      const rowsHtml = visible.map(orderRowHtml).join('');
      if (rowsHtml !== state.ordersRowsSig) {
        state.ordersRowsSig = rowsHtml;
        setTbodyRows(dom.ordersTbody, rowsHtml);
      }
    }
    if (dom.ordersTableWrap) dom.ordersTableWrap.hidden = visible.length === 0;
    if (dom.ordersEmpty) dom.ordersEmpty.hidden = visible.length !== 0;
    if (dom.ordersEmptyTitle && dom.ordersEmptyCopy) {
      if (!state.orders.length) {
        dom.ordersEmptyTitle.textContent = 'No live orders right now';
        dom.ordersEmptyCopy.textContent = 'New orders appear here automatically. Shipped or Delivered orders you move to History stay in Monthly Summary until permanently deleted.';
      } else {
        dom.ordersEmptyTitle.textContent = ORDERS_EMPTY_TITLE;
        dom.ordersEmptyCopy.textContent = ORDERS_EMPTY_COPY;
      }
    }
    if (dom.ordersFootNote) {
      dom.ordersFootNote.textContent = state.orders.length
        ? `Showing ${count(visible.length)} of ${count(state.orders.length)} live ${state.orders.length === 1 ? 'order' : 'orders'} · newest first · orders moved to History live in Monthly Summary`
        : 'No live orders right now — new orders appear here automatically.';
    }
  }

  /* ------------------------------------------------------------
     History / Monthly Summary — month-filtered KPIs, Category &
     Payment charts, and the History list with Permanent Delete
     ------------------------------------------------------------ */
  function monthLongLabelFromKey(key) {
    const [y, m] = String(key || '').split('-').map(Number);
    if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return String(key || '—');
    try {
      return MONTH_LONG_FMT.format(new Date(Date.UTC(y, m - 1, 15, 12, 0, 0)));
    } catch {
      return String(key || '—');
    }
  }

  function historyDateOf(order) {
    return (order && (order.archived_at || order.updated_at || order.estimated_ship_date || order.placed_at)) || null;
  }

  function allOrdersById() {
    const map = new Map();
    for (const order of [...state.archivedOrders, ...state.orders]) {
      if (order && order.id && !map.has(order.id)) map.set(order.id, order);
    }
    return [...map.values()];
  }

  function archiveMonthOptions() {
    if (state.archiveMonthOptionsCache && state.archiveMonthOptionsCache.version === state.dataVersion) {
      return state.archiveMonthOptionsCache.keys;
    }
    const keys = new Set();
    for (const order of allOrdersById()) {
      const key = monthKeyOf(order.placed_at) || monthKeyOf(order.archived_at);
      if (key) keys.add(key);
    }
    const currentKey = state.overview && state.overview.kpis ? String(state.overview.kpis.monthly_key || '') : '';
    if (currentKey) keys.add(currentKey);
    const sorted = [...keys].sort((a, b) => b.localeCompare(a));
    state.archiveMonthOptionsCache = { version: state.dataVersion, keys: sorted };
    return sorted;
  }

  function inArchiveMonth(order, monthKey) {
    if (!order) return false;
    if (monthKey === 'all') return true;
    const key = monthKeyOf(order.placed_at) || monthKeyOf(order.archived_at);
    return key === monthKey;
  }

  function archiveScopeLabel(monthKey) {
    return monthKey === 'all' ? 'All Months' : monthLongLabelFromKey(monthKey);
  }

  function computeArchiveSummary(monthKey) {
    const scoped = allOrdersById().filter((order) => inArchiveMonth(order, monthKey));
    const nonCancelled = scoped.filter((order) => order.order_status !== 'cancelled');
    const historyScoped = state.archivedOrders.filter((order) => order && inArchiveMonth(order, monthKey));

    const products = new Map();
    const categories = new Map();
    let revenue = 0;

    for (const order of nonCancelled) {
      revenue += toNumber(order.total_amount);
      const items = Array.isArray(order.items) ? order.items : [];
      for (const line of items) {
        if (!line) continue;
        const qty = toNumber(line.quantity);
        const lineTotal = toNumber(line.line_total);
        const name = String(line.product_name || 'FAEE Piece').trim() || 'FAEE Piece';
        const pKey = String(line.product_id || name).toLowerCase();
        if (!products.has(pKey)) products.set(pKey, { name, units: 0, revenue: 0 });
        const product = products.get(pKey);
        product.units += qty;
        product.revenue += lineTotal;

        const cKey = String(line.category || 'accessories').toLowerCase();
        const cLabel = String(line.category_label || 'Accessories');
        if (!categories.has(cKey)) categories.set(cKey, { key: cKey, label: cLabel, orders: new Set(), units: 0, revenue: 0 });
        const category = categories.get(cKey);
        category.orders.add(order.id);
        category.units += qty;
        category.revenue += lineTotal;
      }
    }

    const productList = [...products.values()]
      .filter((p) => p.units > 0)
      .sort((a, b) => (b.units - a.units) || (b.revenue - a.revenue) || a.name.localeCompare(b.name));
    const categoryList = [...categories.values()]
      .map((c) => ({ key: c.key, label: c.label, orders: c.orders.size, units: c.units, revenue: c.revenue }))
      .filter((c) => c.orders > 0 || c.units > 0)
      .sort((a, b) => (b.orders - a.orders) || (b.revenue - a.revenue) || a.label.localeCompare(b.label));

    const codOrders = nonCancelled.filter((order) => paymentBadge(order.payment_badge) === 'COD');
    const onlineOrders = nonCancelled.filter((order) => paymentBadge(order.payment_badge) === 'ONLINE');
    const codAmount = codOrders.reduce((sum, order) => sum + toNumber(order.total_amount), 0);
    const onlineAmount = onlineOrders.reduce((sum, order) => sum + toNumber(order.total_amount), 0);
    const historyOrdersInScope = historyScoped.filter((order) => order.order_status !== 'cancelled').length;

    return {
      monthKey,
      label: archiveScopeLabel(monthKey),
      totalOrders: nonCancelled.length,
      cancelledOrders: Math.max(0, scoped.length - nonCancelled.length),
      revenue,
      historyOrders: historyScoped,
      historyTotal: state.archivedOrders.length,
      liveOrders: Math.max(0, nonCancelled.length - historyOrdersInScope),
      topProduct: productList[0] || null,
      topCategory: categoryList[0] || null,
      categories: categoryList,
      cod: { count: codOrders.length, amount: codAmount },
      online: { count: onlineOrders.length, amount: onlineAmount },
    };
  }

  function getArchiveSummaryCached(monthKey) {
    const key = `${state.dataVersion}|${monthKey}`;
    if (state.archiveSummaryCache && state.archiveSummaryCache.key === key) {
      return state.archiveSummaryCache.summary;
    }
    const summary = computeArchiveSummary(monthKey);
    state.archiveSummaryCache = { key, summary };
    return summary;
  }

  function renderArchiveKpis(summary) {
    if (!dom.archiveKpis) return;
    const s = summary;
    const total = s.totalOrders;
    const codPct = pctOf(s.cod.count, total);
    const onlinePct = pctOf(s.online.count, total);
    const splitBar = `<div class="adm-kpi-split" role="img" aria-label="COD ${codPct}% versus Online ${onlinePct}%">
      ${codPct > 0 ? `<span class="is-cod" style="width:${codPct}%"></span>` : ''}
      ${onlinePct > 0 ? `<span class="is-online" style="width:${onlinePct}%"></span>` : ''}
    </div>`;
    const top = s.topProduct;
    const topValue = top ? esc(String(top.name)) : '—';
    const topSub = top
      ? `${esc(count(top.units))} ${esc(plural(top.units, 'piece', 'pieces'))} · ${esc(moneyFine(top.revenue))}${s.topCategory ? ` · Top category: ${esc(s.topCategory.label)}` : ''}`
      : 'No product sales in this period';
    const historyCount = s.historyOrders.length;

    dom.archiveKpis.innerHTML = [
      kpiCard({
        label: 'Total Orders',
        icon: ICONS.orders,
        tone: 'is-blue',
        value: esc(count(total)),
        sub: `${esc(s.label)} · ${esc(count(s.liveOrders))} live · ${esc(count(historyCount))} in History${s.cancelledOrders > 0 ? ` · ${esc(count(s.cancelledOrders))} cancelled excluded` : ''}`,
      }),
      kpiCard({
        label: 'Total Revenue',
        icon: ICONS.revenue,
        tone: 'is-gold',
        value: `${esc(money(s.revenue))}<span class="adm-kpi-unit">AED</span>`,
        sub: `Non-cancelled orders · ${esc(s.label)}`,
      }),
      kpiCard({
        label: 'Top Selling Product',
        icon: ICONS.tag,
        tone: 'is-green',
        value: topValue,
        sub: topSub,
        valueClass: 'is-text',
      }),
      kpiCard({
        label: 'COD vs Online',
        icon: ICONS.split,
        tone: 'is-violet',
        value: `${esc(count(s.cod.count))}<span class="adm-kpi-unit">COD</span> · ${esc(count(s.online.count))}<span class="adm-kpi-unit">Online</span>`,
        sub: `COD ${esc(moneyFine(s.cod.amount))} · Online ${esc(moneyFine(s.online.amount))}`,
        extra: splitBar,
      }),
    ].join('');
  }

  function renderArchiveCategoryChart(summary) {
    const host = dom.chartArchiveCategory;
    if (!host) return;
    const rows = summary.categories;
    if (dom.archiveCategoryNote) {
      dom.archiveCategoryNote.textContent = rows.length
        ? `${count(summary.totalOrders)} ${plural(summary.totalOrders, 'order', 'orders')} · ${count(rows.length)} ${plural(rows.length, 'category', 'categories')}`
        : summary.label;
    }
    if (!rows.length) {
      host.innerHTML = '<div class="adm-chart-empty">No category sales in this period yet.</div>';
      return;
    }
    const maxOrders = Math.max(...rows.map((r) => toNumber(r.orders)), 0);
    const totalOrders = Math.max(1, summary.totalOrders);
    host.innerHTML = `<div class="adm-bars is-wide adm-ms-bars">${rows.map((r, i) => {
      const orders = toNumber(r.orders);
      const share = pctOf(orders, totalOrders);
      const width = maxOrders > 0 ? Math.max(4, Math.min(100, (orders / maxOrders) * 100)) : 0;
      return `<div class="adm-bar-row">
        <span class="adm-bar-label"><span class="adm-bar-name">${esc(r.label)}</span><small>${esc(count(r.units))} ${esc(plural(r.units, 'piece', 'pieces'))} · ${esc(moneyFine(r.revenue))}</small></span>
        <span class="adm-bar-track"><span class="adm-bar-fill${i === 0 ? ' is-gold' : ''}" style="width:${width.toFixed(1)}%"></span></span>
        <span class="adm-bar-value">${esc(count(orders))}<small>${esc(plural(orders, 'order', 'orders'))} · ${esc(String(share))}%</small></span>
      </div>`;
    }).join('')}</div>`;
  }

  function renderArchivePaymentChart(summary) {
    const host = dom.chartArchivePayment;
    if (!host) return;
    const total = summary.totalOrders;
    if (dom.archivePaymentNote) {
      dom.archivePaymentNote.textContent = total ? `${count(total)} ${plural(total, 'order', 'orders')}` : summary.label;
    }
    if (!total) {
      host.innerHTML = '<div class="adm-chart-empty">No payments recorded in this period yet.</div>';
      return;
    }
    const codPct = pctOf(summary.cod.count, total);
    const onlinePct = pctOf(summary.online.count, total);
    const payItem = (cls, dot, label, n, amount, pct) => `<div class="adm-ms-pay-item ${cls}">
        <div class="adm-ms-pay-head">
          <span class="adm-ms-pay-name"><i class="adm-dot ${dot}"></i>${esc(label)}</span>
          <strong class="adm-ms-pay-pct">${esc(String(pct))}%</strong>
        </div>
        <div class="adm-ms-pay-figures">
          <strong>${esc(count(n))}</strong>
          <span>${esc(plural(n, 'order', 'orders'))} · ${esc(moneyFine(amount))}</span>
        </div>
      </div>`;
    host.innerHTML = `<div class="adm-ms-pay">
      <div class="adm-ms-pay-bar" role="img" aria-label="COD ${esc(String(codPct))}% and Online ${esc(String(onlinePct))}% of ${esc(count(total))} orders">
        ${codPct > 0 ? `<span class="is-cod" style="width:${codPct}%"></span>` : ''}
        ${onlinePct > 0 ? `<span class="is-online" style="width:${onlinePct}%"></span>` : ''}
      </div>
      <div class="adm-ms-pay-legend">
        ${payItem('is-cod', 'adm-dot-gold', 'COD', summary.cod.count, summary.cod.amount, codPct)}
        ${payItem('is-online', 'adm-dot-burg', 'ONLINE', summary.online.count, summary.online.amount, onlinePct)}
      </div>
    </div>`;
  }

  function renderArchiveCharts(summary) {
    renderArchiveCategoryChart(summary);
    renderArchivePaymentChart(summary);
  }

  function syncArchiveMonthSelect(keys) {
    const select = dom.archiveMonthSelect;
    if (!select) return;
    const sig = JSON.stringify([state.archiveMonth, keys]);
    if (sig !== state.archiveMonthSig) {
      state.archiveMonthSig = sig;
      select.innerHTML = [
        ...keys.map((key) => `<option value="${esc(key)}">${esc(monthLongLabelFromKey(key))}</option>`),
        '<option value="all">All Months</option>',
      ].join('');
    }
    if (select.value !== state.archiveMonth) select.value = state.archiveMonth;
  }

  function archiveRowHtml(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const names = items.map((it) => it.product_name).filter(Boolean);
    const first = names[0] || 'FAEE Piece';
    const more = Math.max(0, names.length - 1);
    const allNames = names.length ? names.join(', ') : first;
    const qty = toNumber(order.item_count);
    const badge = paymentBadge(order.payment_badge);
    const archBusy = Boolean(state.archiveBusy && state.archiveBusy.orderId === order.id);
    const deleting = Boolean(state.deleteBusy && state.deleteBusy.orderId === order.id);
    const restoring = archBusy && state.archiveBusy.archived === false;
    const historyDate = historyDateOf(order);
    const historyTime = formatTime(historyDate);

    return `<tr data-archive-row="${esc(order.id)}">
      <td>
        <button class="adm-order-link" type="button" data-order-open="${esc(order.id)}" aria-label="Open order ${esc(order.order_number)}">${esc(order.order_number)}</button>
        <span class="adm-cell-sub">${qty > 0 ? `${esc(count(qty))} ${qty === 1 ? 'piece' : 'pieces'}` : '—'}</span>
      </td>
      <td>
        <div class="adm-cust">
          <span class="adm-cust-avatar" aria-hidden="true">${esc(initials(order.customer_name))}</span>
          <span class="adm-cust-meta">
            <span class="adm-cust-name" title="${esc(order.customer_name || 'FAEE Customer')}">${esc(order.customer_name || 'FAEE Customer')}</span>
            <span class="adm-cust-email">${esc(order.customer_email || '—')}</span>
          </span>
        </div>
      </td>
      <td>
        <span class="adm-prod-name" title="Products: ${esc(allNames)}">${esc(first)}</span>
        ${more > 0 ? `<span class="adm-prod-more" title="${esc(allNames)}">+${esc(String(more))} more ${more === 1 ? 'product' : 'products'}</span>` : ''}
      </td>
      <td>
        <span class="adm-date-main">${esc(formatDate(historyDate))}</span>
        <span class="adm-cell-sub">${esc(statusLabel(order.order_status))}${historyTime ? ` · ${esc(historyTime)}` : ''}</span>
      </td>
      <td>${payBadge(badge)}</td>
      <td class="adm-td-right"><span class="adm-money">${esc(money(order.total_amount))}</span></td>
      <td class="adm-td-right">
        <div class="adm-row-actions">
          <button class="adm-row-btn is-restore" type="button" data-archive-toggle="${esc(order.id)}" data-archive-next="0" ${archBusy || deleting ? 'disabled' : ''} title="Restore ${esc(order.order_number)} to Live Orders" aria-label="Restore ${esc(order.order_number)} to Live Orders">${restoring ? 'Restoring…' : '↩ Restore'}</button>
          <button class="adm-row-btn is-danger" type="button" data-permanent-delete="${esc(order.id)}" ${deleting || archBusy ? 'disabled' : ''} title="Permanently delete ${esc(order.order_number)} from History" aria-label="Permanently delete ${esc(order.order_number)} from History">${ICONS.trash}<span>${deleting ? 'Deleting…' : 'Permanent Delete'}</span></button>
        </div>
      </td>
    </tr>`;
  }

  function renderArchiveTable(summary) {
    if (!dom.archiveTbody) return;
    const s = summary;
    const visible = s.historyOrders;
    const totalHistory = s.historyTotal;
    const rowsHtml = visible.map(archiveRowHtml).join('');
    if (rowsHtml !== state.archiveRowsSig) {
      state.archiveRowsSig = rowsHtml;
      setTbodyRows(dom.archiveTbody, rowsHtml);
    }
    if (dom.archiveTableWrap) dom.archiveTableWrap.hidden = visible.length === 0;
    if (dom.archiveEmpty) dom.archiveEmpty.hidden = visible.length !== 0;
    if (dom.archiveEmptyTitle && dom.archiveEmptyCopy) {
      if (!totalHistory) {
        dom.archiveEmptyTitle.textContent = ARCHIVE_EMPTY_TITLE;
        dom.archiveEmptyCopy.textContent = ARCHIVE_EMPTY_COPY;
      } else {
        dom.archiveEmptyTitle.textContent = `No History orders in ${s.label}`;
        dom.archiveEmptyCopy.textContent = 'Choose another month or All Months. Delivered and Shipped orders you move to History are listed here with their full details.';
      }
    }
    if (dom.archiveCount) {
      dom.archiveCount.textContent = totalHistory
        ? `Showing ${count(visible.length)} of ${count(totalHistory)} History ${plural(totalHistory, 'order', 'orders')} · ${s.label}`
        : `0 orders in History · ${s.label}`;
    }
    if (dom.archiveFootNote) {
      dom.archiveFootNote.textContent = totalHistory
        ? 'Permanent Delete removes the order, its line items and its revenue from the database and analytics — this cannot be undone.'
        : 'Orders moved to History keep their product and delivery details until you permanently delete them.';
    }
  }

  function renderArchiveView() {
    if (!dom.archiveKpis) return;
    const hasData = Boolean(state.overview) || state.orders.length > 0 || state.archivedOrders.length > 0;
    if (!hasData) return;

    const keys = archiveMonthOptions();
    const currentKey = state.overview && state.overview.kpis ? String(state.overview.kpis.monthly_key || '') : '';
    if (!state.archiveMonth) state.archiveMonth = currentKey || keys[0] || 'all';
    if (state.archiveMonth !== 'all' && !keys.includes(state.archiveMonth)) state.archiveMonth = 'all';
    syncArchiveMonthSelect(keys);

    const renderKey = [
      state.dataVersion,
      state.archiveMonth,
      currentKey,
      state.archiveBusy ? `${state.archiveBusy.orderId}:${state.archiveBusy.archived}` : '-',
      state.deleteBusy ? state.deleteBusy.orderId : '-',
      state.statusBusy ? `${state.statusBusy.orderId}:${state.statusBusy.status}` : '-',
    ].join('|');
    if (state.archiveRenderedKey === renderKey && dom.archiveKpis && !dom.archiveKpis.querySelector('.adm-kpi-skeleton')) {
      return;
    }
    state.archiveRenderedKey = renderKey;

    const summary = getArchiveSummaryCached(state.archiveMonth);
    if (dom.archiveRangeNote) {
      dom.archiveRangeNote.textContent = state.archiveMonth === 'all'
        ? `All Months · ${count(summary.totalOrders)} non-cancelled ${plural(summary.totalOrders, 'order', 'orders')} across Live Orders and History.`
        : `${summary.label} · ${count(summary.totalOrders)} non-cancelled ${plural(summary.totalOrders, 'order', 'orders')} across Live Orders and History.`;
    }
    renderArchiveKpis(summary);
    renderArchiveCharts(summary);
    renderArchiveTable(summary);
  }

  /* ------------------------------------------------------------
     Customers — identity & contact details only
     ------------------------------------------------------------ */
  function filteredCustomers() {
    const q = String(state.customersSearch || '').trim().toLowerCase();
    if (!q) return state.customers;
    return state.customers.filter((c) => {
      if (!c) return false;
      return [c.full_name, c.email, c.phone, c.city, c.country, c.location]
        .filter(Boolean).join(' ').toLowerCase().includes(q);
    });
  }

  function customerRowHtml(c) {
    return `<tr data-customer-row="${esc(c.id)}">
      <td>
        <div class="adm-cust">
          <span class="adm-cust-avatar" aria-hidden="true">${esc(initials(c.full_name))}</span>
          <span class="adm-cust-meta"><span class="adm-cust-name">${esc(c.full_name || 'FAEE Customer')}</span></span>
        </div>
      </td>
      <td><span class="adm-wrap-anywhere">${esc(c.email || '—')}</span></td>
      <td><span class="adm-wrap-anywhere">${esc(c.phone || '—')}</span></td>
      <td><span class="adm-wrap-anywhere">${esc(c.location || '—')}</span></td>
      <td><span>${esc(formatDate(c.joined_at))}</span></td>
    </tr>`;
  }

  function renderCustomers() {
    if (!dom.customersTbody) return;
    const visible = filteredCustomers();
    const total = state.customers.length;
    const rowsHtml = visible.map(customerRowHtml).join('');
    if (rowsHtml !== state.customersRowsSig) {
      state.customersRowsSig = rowsHtml;
      setTbodyRows(dom.customersTbody, rowsHtml);
    }
    if (dom.customersTableWrap) dom.customersTableWrap.hidden = visible.length === 0;
    if (dom.customersEmpty) dom.customersEmpty.hidden = visible.length !== 0;
    if (dom.customersCount) {
      dom.customersCount.textContent = `Showing ${count(visible.length)} of ${count(total)} ${total === 1 ? 'customer' : 'customers'}`;
    }
  }

  function renderNavCounts() {
    if (dom.navOrdersCount) dom.navOrdersCount.textContent = count(state.orders.length);
    if (dom.navArchiveCount) dom.navArchiveCount.textContent = count(state.archivedOrders.length);
    if (dom.navCustomersCount) dom.navCustomersCount.textContent = count(state.customers.length);
    if (dom.navCatalogCount) {
      dom.navCatalogCount.textContent = count(Math.max(
        Number(state.catalogFullTotal) || 0,
        (state.catalogAll || []).length,
        (state.catalog || []).length,
      ));
    }
  }

  /* ------------------------------------------------------------
     Order state helpers + drawer
     ------------------------------------------------------------ */
  function findOrderEverywhere(id) {
    if (!id) return null;
    return state.orders.find((o) => o && o.id === id) || state.archivedOrders.find((o) => o && o.id === id) || null;
  }

  function sortByPlacedDesc(list) {
    list.sort((a, b) => (Date.parse(b && b.placed_at) || 0) - (Date.parse(a && a.placed_at) || 0));
  }

  function replaceOrderInState(updated) {
    if (!updated || !updated.id) return;
    state.orders = state.orders.filter((o) => o && o.id !== updated.id);
    state.archivedOrders = state.archivedOrders.filter((o) => o && o.id !== updated.id);
    if (updated.archived) state.archivedOrders.push(updated);
    else state.orders.push(updated);
    sortByPlacedDesc(state.orders);
    sortByPlacedDesc(state.archivedOrders);
    bumpDataVersion();
  }

  function isEditingEtaIn(container) {
    const active = document.activeElement;
    return Boolean(container && active && active.matches && active.matches('[data-eta-input]') && container.contains(active));
  }

  function drawerItemHtml(line) {
    const img = safeImage(line.image_url);
    const qty = toNumber(line.quantity);
    const thumb = img
      ? `<span class="adm-item-thumb"><img src="${esc(img)}" alt="" loading="lazy" decoding="async" /></span>`
      : '<span class="adm-item-thumb is-empty" aria-hidden="true"></span>';
    return `<li class="adm-order-item">
      ${thumb}
      <div class="adm-item-main">
        <div class="adm-item-name">${esc(line.product_name || 'FAEE Piece')}</div>
        <div class="adm-item-tags">
          <span class="adm-item-tag is-cat">${esc(line.category_label || 'Accessories')}</span>
          <span class="adm-item-tag">Size: ${esc(line.size || 'Free Size')}</span>
          <span class="adm-item-tag">Qty: ${esc(count(qty))}</span>
        </div>
      </div>
      <div class="adm-item-price">
        <strong>${esc(money(line.line_total))} AED</strong>
        <small>${esc(money(line.unit_price))} × ${esc(count(qty))}</small>
      </div>
    </li>`;
  }

  function drawerBodyHtml(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const addr = order.shipping_address && typeof order.shipping_address === 'object' ? order.shipping_address : {};
    const archived = Boolean(order.archived);
    const busy = Boolean(state.statusBusy && state.statusBusy.orderId === order.id);
    const pendingStatus = busy ? state.statusBusy.status : '';
    const archBusy = Boolean(state.archiveBusy && state.archiveBusy.orderId === order.id);
    const deleting = Boolean(state.deleteBusy && state.deleteBusy.orderId === order.id);
    const archiving = archBusy && state.archiveBusy.archived === true;
    const restoring = archBusy && state.archiveBusy.archived === false;
    const etaSaving = Boolean(state.etaBusy && state.etaBusy.orderId === order.id);
    const canArchive = canArchiveStatus(order.order_status);
    const badge = paymentBadge(order.payment_badge);
    const shipping = toNumber(order.shipping_fee);
    const qtyTotal = toNumber(order.item_count);
    const eta = etaDaysOf(order);
    const wa = whatsappLink(order);

    const addressLines = [
      addr.line1 ? `<span>${esc(addr.line1)}</span>` : '',
      addr.line2 ? `<span>${esc(addr.line2)}</span>` : '',
      [addr.city, addr.country].filter(Boolean).length ? `<span>${esc([addr.city, addr.country].filter(Boolean).join(', '))}</span>` : '',
      addr.postal_code ? `<span>${esc(addr.postal_code)}</span>` : '',
    ].filter(Boolean);
    const phone = addr.phone || order.customer_phone || '';
    const hasAddress = addressLines.length > 0 || Boolean(phone);

    const statusButtons = [...FULFILMENT_FLOW, 'cancelled'].map((status) => {
      const current = order.order_status === status;
      const saving = busy && pendingStatus === status;
      const isCancel = status === 'cancelled';
      return `<button class="adm-status-btn${current ? ' is-current' : ''}${isCancel ? ' is-cancel' : ''}${saving ? ' is-busy' : ''}" type="button" data-status-set="${status}" aria-pressed="${current}" ${busy || archBusy || deleting ? 'disabled' : ''}>${saving ? 'Saving…' : esc(statusLabel(status))}${current && !saving ? ' ✓' : ''}</button>`;
    }).join('');

    const archiveBanner = archived
      ? `<div class="adm-arch-banner" role="status">
          <div class="adm-arch-banner-text">
            <strong>In History · Monthly Summary</strong>
            <span>Moved to History${order.archived_at ? ` on ${esc(formatDateTime(order.archived_at))}` : ''}${order.archived_from_status ? ` from ${esc(statusLabel(order.archived_from_status))}` : ''}. Customer tracking and PDF bills keep working until you permanently delete it.</span>
          </div>
          <button class="adm-btn adm-btn-ghost adm-archive-restore" type="button" data-archive-toggle="${esc(order.id)}" data-archive-next="0" ${archBusy || deleting ? 'disabled' : ''}>${restoring ? 'Restoring…' : '↩ Restore to Live Orders'}</button>
        </div>`
      : '';

    const archiveSection = `<section class="adm-drawer-section" aria-label="History and monthly summary">
        <div class="adm-drawer-section-head">
          <h3>${archived ? 'History Storage' : 'Move to History'}</h3>
          <span class="adm-section-note">${archived ? 'Kept until permanently deleted' : (canArchive ? 'Ready to move to History' : 'Available once Shipped or Delivered')}</span>
        </div>
        ${archived
          ? `<p class="adm-status-hint">This ${esc(statusLabel(order.order_status))} order is stored in History and still counted in Monthly Summary analytics. Restore it to Live Orders any time, or permanently delete it — permanent delete removes the order, its products and its revenue for good.</p>
            <div class="adm-archive-actions">
              <button class="adm-btn adm-btn-ghost adm-archive-btn is-restore" type="button" data-archive-toggle="${esc(order.id)}" data-archive-next="0" ${archBusy || deleting ? 'disabled' : ''}>${restoring ? 'Restoring…' : '↩ Restore to Live Orders'}</button>
              <button class="adm-btn adm-btn-danger adm-archive-btn is-delete" type="button" data-permanent-delete="${esc(order.id)}" ${deleting || archBusy ? 'disabled' : ''}>${ICONS.trash}<span>${deleting ? 'Deleting…' : 'Permanent Delete'}</span></button>
            </div>`
          : canArchive
            ? `<p class="adm-status-hint">Move this ${esc(statusLabel(order.order_status))} order out of Live Orders into History. It keeps its product and delivery details and stays counted in every Monthly Summary chart and total until you permanently delete it.</p>
            <button class="adm-btn adm-btn-primary adm-archive-btn is-done" type="button" data-archive-toggle="${esc(order.id)}" data-archive-next="1" ${archBusy || deleting ? 'disabled' : ''}>${archiving ? 'Moving…' : 'Move to History'}</button>`
            : `<p class="adm-status-hint">Only Shipped or Delivered orders can be moved to History. Update the status above first — nothing is deleted, the order moves out of Live Orders with its details intact.</p>`}
      </section>`;

    const etaSection = `<section class="adm-drawer-section" aria-label="Shipping ETA">
        <div class="adm-drawer-section-head">
          <h3>Shipping ETA</h3>
          <span class="adm-section-note">${esc(String(eta))} ${plural(eta, 'day', 'days')} · ships by ${esc(formatDate(order.estimated_ship_date))}</span>
        </div>
        <p class="adm-status-hint">Whole days from the order date (${MIN_ETA_DAYS}–${MAX_ETA_DAYS}). Saving updates the Live Orders table and the WhatsApp confirmation message.</p>
        <div class="adm-eta-editor${etaSaving ? ' is-saving' : ''}">
          <label class="adm-eta-edit-label" for="drawerEtaInput">Days to ship</label>
          <input class="adm-input adm-eta-edit-input" id="drawerEtaInput" type="number" inputmode="numeric" min="${MIN_ETA_DAYS}" max="${MAX_ETA_DAYS}" step="1" value="${eta}" data-eta-input="${esc(order.id)}" aria-label="Shipping ETA in days for ${esc(order.order_number)}" />
          <button class="adm-btn adm-btn-primary adm-eta-save" type="button" data-eta-save="${esc(order.id)}" ${etaSaving ? 'disabled' : ''}>${etaSaving ? 'Saving…' : 'Save ETA'}</button>
        </div>
      </section>`;

    const waSection = `<section class="adm-drawer-section" aria-label="WhatsApp customer confirmation">
        <div class="adm-drawer-section-head">
          <h3>WhatsApp Customer</h3>
          <span class="adm-section-note">${wa.digits ? `+${esc(wa.digits)}` : 'No phone on file'}</span>
        </div>
        <p class="adm-status-hint">One click opens WhatsApp with a polite FAEE order confirmation ready to send${wa.href ? ` to ${esc(order.customer_name || 'the customer')}` : ' — add a phone number to the order to enable it'}.</p>
        ${wa.href
          ? `<a class="adm-wa-cta" href="${esc(wa.href)}" target="_blank" rel="noopener noreferrer" aria-label="Send WhatsApp confirmation for ${esc(order.order_number)}">${WA_ICON}<span>Send WhatsApp confirmation</span></a>`
          : `<span class="adm-wa-cta is-disabled" aria-disabled="true">${WA_ICON}<span>No phone number available</span></span>`}
        <div class="adm-wa-preview">
          <span class="adm-wa-preview-label">Message preview</span>
          <p>${esc(wa.message)}</p>
        </div>
      </section>`;

    return `${archiveBanner}
      <div class="adm-detail-grid">
        <div class="adm-detail">
          <span class="adm-detail-label">Order ID</span>
          <span class="adm-detail-value">${esc(order.order_number || '—')}</span>
          <span class="adm-detail-sub">${archived ? 'Moved to History' : 'FAEE live order'}</span>
        </div>
        <div class="adm-detail">
          <span class="adm-detail-label">Customer Name</span>
          <span class="adm-detail-value">${esc(order.customer_name || 'FAEE Customer')}</span>
          <span class="adm-detail-sub">${esc(order.customer_email || '—')}</span>
        </div>
        <div class="adm-detail">
          <span class="adm-detail-label">Order Date / Time</span>
          <span class="adm-detail-value">${esc(formatDate(order.placed_at))}</span>
          <span class="adm-detail-sub">${esc(formatTime(order.placed_at) || '—')}</span>
        </div>
        <div class="adm-detail">
          <span class="adm-detail-label">Total Amount</span>
          <span class="adm-detail-value">${esc(money(order.total_amount))} ${esc(order.currency || 'AED')}</span>
          <span class="adm-detail-sub">${shipping > 0 ? `Includes ${esc(money(shipping))} AED shipping` : 'Free shipping'}</span>
        </div>
        <div class="adm-detail">
          <span class="adm-detail-label">Payment Method</span>
          <span class="adm-detail-value">${payBadge(badge)}</span>
          <span class="adm-detail-sub">Payment status: ${esc(paymentWord(order.payment_status))}</span>
        </div>
        <div class="adm-detail">
          <span class="adm-detail-label">Current Status</span>
          <span class="adm-detail-value">${statusBadge(order.order_status)}</span>
          <span class="adm-detail-sub">${order.updated_at ? `Updated ${esc(formatDateTime(order.updated_at))}` : 'Live status'}</span>
        </div>
        <div class="adm-detail">
          <span class="adm-detail-label">Shipping ETA</span>
          <span class="adm-detail-value">${esc(String(eta))} ${plural(eta, 'day', 'days')}</span>
          <span class="adm-detail-sub">Ships by ${esc(formatDate(order.estimated_ship_date))}</span>
        </div>
        ${archived
          ? `<div class="adm-detail">
              <span class="adm-detail-label">Moved to History</span>
              <span class="adm-detail-value">${esc(formatDate(order.archived_at))}</span>
              <span class="adm-detail-sub">${esc(formatTime(order.archived_at) || '—')}${order.archived_from_status ? ` · from ${esc(statusLabel(order.archived_from_status))}` : ''}</span>
            </div>`
          : ''}
      </div>

      ${archiveSection}
      ${etaSection}
      ${waSection}

      <section class="adm-drawer-section" aria-label="Products">
        <div class="adm-drawer-section-head">
          <h3>Products</h3>
          <span class="adm-section-note">${esc(count(qtyTotal))} ${qtyTotal === 1 ? 'piece' : 'pieces'} · ${esc(count(items.length))} ${items.length === 1 ? 'line' : 'lines'}</span>
        </div>
        ${items.length
          ? `<ul class="adm-order-items">${items.map(drawerItemHtml).join('')}</ul>`
          : '<p class="adm-bars-empty">No line items recorded for this order.</p>'}
        <div class="adm-totals">
          <div class="adm-totals-row"><span>Subtotal</span><strong>${esc(money(order.subtotal))} AED</strong></div>
          <div class="adm-totals-row"><span>Shipping</span><strong>${shipping > 0 ? `${esc(money(shipping))} AED` : 'Free'}</strong></div>
          <div class="adm-totals-row is-grand"><span>Total</span><strong>${esc(money(order.total_amount))} AED</strong></div>
        </div>
      </section>

      <section class="adm-drawer-section" aria-label="Update order status">
        <div class="adm-drawer-section-head">
          <h3>Update Status</h3>
          <span class="adm-section-note">${busy ? 'Saving…' : 'Live sync'}</span>
        </div>
        <p class="adm-status-hint">One click updates the live order — the customer's Track Order page shows the new stage immediately.</p>
        <div class="adm-status-actions">${statusButtons}</div>
      </section>

      <section class="adm-drawer-section" aria-label="Shipping address">
        <div class="adm-drawer-section-head">
          <h3>Shipping Address</h3>
          ${phone ? `<span class="adm-section-note">${esc(phone)}</span>` : ''}
        </div>
        ${hasAddress
          ? `<div class="adm-address">
              <strong>${esc(order.customer_name || 'FAEE Customer')}</strong>
              ${addressLines.join('')}
              ${phone ? `<span class="adm-address-phone">${esc(phone)}</span>` : ''}
            </div>`
          : '<p class="adm-bars-empty">No shipping address on file for this order.</p>'}
      </section>`;
  }

  function setDrawerHead(order) {
    if (dom.orderDrawerKicker) {
      dom.orderDrawerKicker.textContent = order.archived ? 'History · Monthly Summary' : 'Live Order';
      dom.orderDrawerKicker.classList.toggle('is-archived', Boolean(order.archived));
    }
    if (dom.orderDrawerTitle) dom.orderDrawerTitle.textContent = order.archived ? 'History order details' : 'Order details';
    if (dom.orderDrawerNumber) dom.orderDrawerNumber.textContent = order.order_number || 'Order';
  }

  function renderOpenDrawer() {
    if (!state.activeOrderId) return;
    const order = findOrderEverywhere(state.activeOrderId);
    if (!order) { closeDrawer(true); return; }
    if (isEditingEtaIn(dom.orderDrawerBody)) return;
    setDrawerHead(order);
    if (dom.orderDrawerBody) dom.orderDrawerBody.innerHTML = drawerBodyHtml(order);
  }

  function openOrder(id) {
    const order = findOrderEverywhere(id);
    if (!order || !dom.orderDrawer) return;
    const active = document.activeElement;
    state.lastOrderTrigger = active && active.closest ? active.closest('[data-order-open]') : null;
    state.activeOrderId = id;
    setDrawerHead(order);
    if (dom.orderDrawerBody) dom.orderDrawerBody.innerHTML = drawerBodyHtml(order);
    clearTimeout(state.drawerHideTimer);
    dom.orderDrawer.hidden = false;
    void dom.orderDrawer.offsetWidth;
    dom.orderDrawer.classList.add('is-open');
    dom.orderDrawer.setAttribute('aria-hidden', 'false');
    syncBodyScroll();
    setTimeout(() => {
      if (state.activeOrderId === id && dom.orderDrawerPanel) {
        try { dom.orderDrawerPanel.focus({ preventScroll: true }); } catch { dom.orderDrawerPanel.focus(); }
      }
    }, 40);
  }

  function closeDrawer(immediate = false) {
    if (!dom.orderDrawer) return;
    state.activeOrderId = null;
    dom.orderDrawer.classList.remove('is-open');
    dom.orderDrawer.setAttribute('aria-hidden', 'true');
    clearTimeout(state.drawerHideTimer);
    if (immediate) {
      dom.orderDrawer.hidden = true;
    } else {
      state.drawerHideTimer = setTimeout(() => {
        if (!state.activeOrderId) dom.orderDrawer.hidden = true;
      }, 280);
    }
    syncBodyScroll();
    const trigger = state.lastOrderTrigger;
    state.lastOrderTrigger = null;
    if (!immediate && trigger && trigger.isConnected) {
      try { trigger.focus({ preventScroll: true }); } catch { /* element gone */ }
    }
  }

  /* ------------------------------------------------------------
     Status persistence — PATCH /api/admin/orders/:id/status
     ------------------------------------------------------------ */
  async function updateOrderStatus(orderId, status) {
    if (!orderId || !ORDER_STATUSES.includes(status)) return;
    if (state.statusBusy) return;
    const order = findOrderEverywhere(orderId);
    if (!order) return;
    if (order.order_status === status) {
      toast(`${order.order_number} is already marked ${statusLabel(status)}.`);
      return;
    }

    const previousOrder = { ...order };
    state.statusBusy = { orderId, status };
    /* Optimistic UI: show the new status immediately, sync in background. */
    order.order_status = status;
    order.updated_at = new Date().toISOString();
    replaceOrderInState(order);
    state.lastFilterAt = Date.now();
    refreshOrderViews();

    let succeeded = false;
    let message = '';
    try {
      const res = await apiRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/status`, {
        method: 'PATCH',
        body: { status },
      });
      const updated = res && res.data && res.data.id ? res.data : null;
      if (updated) {
        replaceOrderInState(updated);
      } else {
        order.order_status = status;
        order.updated_at = new Date().toISOString();
        replaceOrderInState(order);
      }
      message = (res && res.message) || `${order.order_number} marked ${statusLabel(status)} — live tracking updated.`;
      succeeded = true;
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) {
        replaceOrderInState(previousOrder);
        state.statusBusy = null;
        handleAuthLost('Your admin session has expired — sign in again to continue.');
        return;
      }
      replaceOrderInState(previousOrder);
      message = (error && error.message) || 'The status could not be saved. Please try again.';
    }

    state.statusBusy = null;
    refreshOrderViews();
    if (succeeded) {
      toast(message);
      loadDashboard({ silent: true });
    } else {
      toast(message, true);
    }
  }

  /* ------------------------------------------------------------
     History / Move + Restore — PATCH /api/admin/orders/:id/archive
     Moves Shipped / Delivered rows out of Live Orders into History
     (never deletes, never changes order_status).
     ------------------------------------------------------------ */
  async function toggleArchive(orderId, archived) {
    const order = findOrderEverywhere(orderId);
    if (!order || state.archiveBusy || state.deleteBusy) return;
    const want = Boolean(archived);
    if (want && !canArchiveStatus(order.order_status)) {
      toast(`${order.order_number} can only be moved to History once it is marked Shipped or Delivered.`, true);
      return;
    }
    if (want === Boolean(order.archived)) return;

    const previousOrder = { ...order };

    state.archiveBusy = { orderId, archived: want };
    /* Optimistic UI: move/restore immediately, sync in background. */
    order.archived = want;
    order.archived_at = want ? new Date().toISOString() : null;
    order.archived_from_status = want ? order.order_status : null;
    replaceOrderInState(order);
    state.lastFilterAt = Date.now();
    refreshOrderViews();

    let succeeded = false;
    let message = '';
    try {
      const res = await apiRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/archive`, {
        method: 'PATCH',
        body: { archived: want },
      });
      const updated = res && res.data && res.data.id ? res.data : null;
      if (updated) {
        replaceOrderInState(updated);
      } else {
        order.archived = want;
        order.archived_at = want ? new Date().toISOString() : null;
        order.archived_from_status = want ? order.order_status : null;
        replaceOrderInState(order);
      }
      message = (res && res.message) || (want
        ? `${order.order_number} moved to History — details kept until you permanently delete it.`
        : `${order.order_number} restored to Live Orders.`);
      succeeded = true;
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) {
        replaceOrderInState(previousOrder);
        state.archiveBusy = null;
        handleAuthLost('Your admin session has expired — sign in again to continue.');
        return;
      }
      replaceOrderInState(previousOrder);
      message = (error && error.message) || 'The order could not be moved to History. Please try again.';
    }

    state.archiveBusy = null;
    refreshOrderViews();
    if (succeeded) {
      toast(message);
      loadDashboard({ silent: true });
    } else {
      toast(message, true);
    }
  }

  /* ------------------------------------------------------------
     Permanent Delete — DELETE /api/admin/orders/:id
     Only orders already in History can be permanently deleted.
     Removes the order, its line items and its revenue for good.
     ------------------------------------------------------------ */
  async function deleteOrderPermanently(orderId) {
    const order = findOrderEverywhere(orderId);
    if (!order || state.deleteBusy || state.archiveBusy) return;
    if (!order.archived) {
      toast(`${order.order_number} must be moved to History before it can be permanently deleted.`, true);
      return;
    }

    let confirmed = false;
    try {
      confirmed = window.confirm(`Permanently delete ${order.order_number}?\n\nThis removes the order, its products and its revenue from History and analytics for good. This cannot be undone.`);
    } catch {
      confirmed = false;
    }
    if (!confirmed) return;

    const previousOrders = state.orders;
    const previousArchived = state.archivedOrders;
    state.deleteBusy = { orderId };
    /* Optimistic UI: remove immediately, sync in background. */
    state.archivedOrders = state.archivedOrders.filter((o) => o && o.id !== orderId);
    state.orders = state.orders.filter((o) => o && o.id !== orderId);
    if (state.activeOrderId === orderId) closeDrawer(true);
    bumpDataVersion();
    state.lastFilterAt = Date.now();
    refreshOrderViews();

    let succeeded = false;
    let message = '';
    try {
      const res = await apiRequest(`/api/admin/orders/${encodeURIComponent(orderId)}`, { method: 'DELETE' });
      message = (res && res.message) || `${order.order_number} permanently deleted from History.`;
      succeeded = true;
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) {
        state.orders = previousOrders;
        state.archivedOrders = previousArchived;
        bumpDataVersion();
        state.deleteBusy = null;
        handleAuthLost('Your admin session has expired — sign in again to continue.');
        return;
      }
      state.orders = previousOrders;
      state.archivedOrders = previousArchived;
      bumpDataVersion();
      message = (error && error.message) || 'The order could not be permanently deleted. Please try again.';
    }

    state.deleteBusy = null;
    refreshOrderViews();
    if (succeeded) {
      toast(message);
      loadDashboard({ silent: true });
    } else {
      toast(message, true);
    }
  }

  /* Refresh button inside History / Monthly Summary. */
  async function refreshArchive() {
    if (!session || state.loading) return;
    if (state.statusBusy || state.archiveBusy || state.etaBusy || state.deleteBusy) return;
    if (dom.archiveRefreshBtn) {
      dom.archiveRefreshBtn.disabled = true;
      dom.archiveRefreshBtn.classList.add('is-spinning');
    }
    try {
      await loadDashboard({ silent: true });
    } finally {
      if (dom.archiveRefreshBtn) {
        dom.archiveRefreshBtn.disabled = false;
        dom.archiveRefreshBtn.classList.remove('is-spinning');
      }
    }
  }

  /* ------------------------------------------------------------
     Editable Shipping ETA — PATCH /api/admin/orders/:id/eta
     ------------------------------------------------------------ */
  async function saveShippingEta(orderId, rawValue, inputEl) {
    const order = findOrderEverywhere(orderId);
    if (!order || !orderId) return;
    const current = etaDaysOf(order);
    const text = String(rawValue == null ? '' : rawValue).trim();
    const days = Number(text);
    const wrapOf = (el) => (el && el.closest ? el.closest('.adm-eta, .adm-eta-editor') : null);

    if (!text || !Number.isInteger(days) || days < MIN_ETA_DAYS || days > MAX_ETA_DAYS) {
      if (inputEl) inputEl.value = String(current);
      toast(`Shipping ETA for ${order.order_number} must be a whole number of days between ${MIN_ETA_DAYS} and ${MAX_ETA_DAYS}.`, true);
      return;
    }
    if (days === current) {
      if (inputEl) inputEl.value = String(current);
      return;
    }
    if (state.etaBusy) {
      if (inputEl) inputEl.value = String(current);
      return;
    }

    const previousOrder = { ...order };
    const placedTs = Date.parse(order.placed_at);
    state.etaBusy = { orderId };
    /* Optimistic UI: apply the new ETA immediately, sync in background. */
    order.shipping_eta_days = days;
    order.estimated_ship_date = Number.isFinite(placedTs) ? new Date(placedTs + days * DAY_MS).toISOString() : null;
    order.updated_at = new Date().toISOString();
    replaceOrderInState(order);
    refreshOrderViews();
    const activeEtaInput = inputEl && inputEl.isConnected ? inputEl : null;
    if (activeEtaInput) {
      activeEtaInput.disabled = true;
      const wrap = wrapOf(activeEtaInput);
      if (wrap) wrap.classList.add('is-saving');
    }

    let succeeded = false;
    let message = '';
    try {
      const res = await apiRequest(`/api/admin/orders/${encodeURIComponent(orderId)}/eta`, {
        method: 'PATCH',
        body: { eta_days: days },
      });
      const updated = res && res.data && res.data.id ? res.data : null;
      if (updated) {
        replaceOrderInState(updated);
      } else {
        order.shipping_eta_days = days;
        order.estimated_ship_date = Number.isFinite(placedTs) ? new Date(placedTs + days * DAY_MS).toISOString() : null;
        replaceOrderInState(order);
      }
      message = (res && res.message) || `${order.order_number} shipping ETA set to ${days} ${plural(days, 'day', 'days')}.`;
      succeeded = true;
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) {
        replaceOrderInState(previousOrder);
        state.etaBusy = null;
        handleAuthLost('Your admin session has expired — sign in again to continue.');
        return;
      }
      replaceOrderInState(previousOrder);
      message = (error && error.message) || 'The shipping ETA could not be saved. Please try again.';
    }

    state.etaBusy = null;
    if (succeeded) {
      const active = document.activeElement;
      if (active && active.matches && active.matches('[data-eta-input]')) {
        try { active.blur(); } catch { /* ignore */ }
      }
      toast(message);
      refreshOrderViews();
    } else {
      if (inputEl) {
        inputEl.disabled = false;
        const wrap = wrapOf(inputEl);
        if (wrap) wrap.classList.remove('is-saving');
        if (inputEl.isConnected) inputEl.value = String(etaDaysOf(previousOrder));
      }
      refreshOrderViews();
      toast(message, true);
    }
  }

  /* ------------------------------------------------------------
     Dashboard loading + session transitions
     ------------------------------------------------------------ */
  /* ------------------------------------------------------------
     Response-shape normalisers
     ------------------------------------------------------------ */
  function extractList(res, keys = []) {
    if (Array.isArray(res)) return res;
    if (!res || typeof res !== 'object') return [];
    if (Array.isArray(res.data)) return res.data;
    for (const key of keys) {
      if (Array.isArray(res[key])) return res[key];
    }
    if (res.data && typeof res.data === 'object') {
      for (const key of keys) {
        if (Array.isArray(res.data[key])) return res.data[key];
      }
    }
    return [];
  }

  function extractOverview(res) {
    if (!res || typeof res !== 'object') return null;
    if (res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      if (res.data.kpis || res.data.monthly || res.data.overview) {
        return res.data.overview && typeof res.data.overview === 'object' && !res.data.overview.kpis
          ? res.data.overview
          : res.data;
      }
    }
    if (res.overview && typeof res.overview === 'object') return res.overview;
    if (res.kpis || res.monthly) return res;
    return null;
  }

  function applyDashboardPayload(overview, liveSource, archivedSource, customersSource) {
    state.overview = overview || null;
    const liveRows = Array.isArray(liveSource) ? liveSource.filter(Boolean) : [];
    state.orders = liveRows.filter((o) => !o.archived);
    sortByPlacedDesc(state.orders);
    const archivedById = new Map();
    for (const row of [...liveRows.filter((o) => o.archived), ...(Array.isArray(archivedSource) ? archivedSource.filter(Boolean) : [])]) {
      if (!row || !row.id) continue;
      archivedById.set(row.id, row.archived ? row : { ...row, archived: true });
    }
    state.archivedOrders = [...archivedById.values()];
    sortByPlacedDesc(state.archivedOrders);
    state.customers = Array.isArray(customersSource) ? customersSource.filter(Boolean) : [];
    state.lastSync = new Date();
    bumpDataVersion();
  }

  function renderAll() {
    renderNavCounts();
    renderOverview();
    renderOrders();
    renderArchiveView();
    renderCustomers();
    if (state.activeOrderId) renderOpenDrawer();
  }

  async function loadDashboard(options = {}) {
    if (!session || state.loading) return;
    state.loading = true;
    const ownsSyncState = state.view !== 'catalog';
    if (ownsSyncState) setSyncState('syncing');
    if (dom.adminRefreshBtn) dom.adminRefreshBtn.classList.add('is-spinning');
    const tokenAtStart = session.token;

    try {
      const [overviewRes, ordersRes, archiveRes, customersRes] = await Promise.all([
        apiRequest('/api/admin/overview'),
        apiRequest('/api/admin/orders'),
        apiRequest('/api/admin/archive'),
        apiRequest('/api/admin/customers'),
      ]);
      if (!session || session.token !== tokenAtStart) return;

      const overview = extractOverview(overviewRes);
      const liveRows = extractList(ordersRes, ['orders', 'items', 'rows']);
      const archivedRows = extractList(archiveRes, ['orders', 'archive', 'archivedOrders', 'archived', 'items', 'rows']);
      const customers = extractList(customersRes, ['customers', 'users', 'rows']);

      if (!overview) {
        const failure = new Error('The FAEE server returned no dashboard summary. Please retry.');
        failure.code = 'empty_response';
        throw failure;
      }

      applyDashboardPayload(overview, liveRows, archivedRows, customers);
      renderAll();
      if (ownsSyncState && state.view !== 'catalog') {
        hideError();
        setSyncState('live');
      }
    } catch (error) {
      if (!session || session.token !== tokenAtStart) return;
      if (error && (error.status === 401 || error.status === 403)) {
        handleAuthLost(error.status === 403
          ? 'Admin access is required for this console — sign in with an admin account.'
          : 'Your admin session has expired — sign in again.');
        return;
      }
      if (!isAbortError(error)) pauseAutoRefreshAfterFailure();
      if (ownsSyncState && state.view !== 'catalog') {
        setSyncState('error');
        showError((error && error.message) || 'Live data could not be loaded.');
      }
    } finally {
      state.loading = false;
      if (dom.adminRefreshBtn) dom.adminRefreshBtn.classList.remove('is-spinning');
    }
    void options;
  }

  function resetDashboardDom() {
    Object.keys(MARKUP_KEYS).forEach((key) => {
      const el = dom[MARKUP_KEYS[key]];
      if (el) el.innerHTML = initialMarkup[key] || '';
    });
    if (dom.insightMonthNote) dom.insightMonthNote.textContent = '';
    if (dom.categoryTotalNote) dom.categoryTotalNote.textContent = '';
    if (dom.pipelineTotalNote) dom.pipelineTotalNote.textContent = '';
    if (dom.monthlyTotalNote) dom.monthlyTotalNote.textContent = '';
    if (dom.monthlyTbody) dom.monthlyTbody.innerHTML = '';
    if (dom.monthlyTableWrap) dom.monthlyTableWrap.hidden = false;
    if (dom.monthlyEmpty) dom.monthlyEmpty.hidden = true;
    if (dom.ordersSearch) dom.ordersSearch.value = '';
    if (dom.customersSearch) dom.customersSearch.value = '';
    if (dom.ordersPaymentFilter) dom.ordersPaymentFilter.value = 'all';
    if (dom.ordersStatusFilters) dom.ordersStatusFilters.innerHTML = '';
    if (dom.archiveMonthSelect) dom.archiveMonthSelect.innerHTML = '<option value="all">All Months</option>';
    if (dom.ordersTbody) dom.ordersTbody.innerHTML = '';
    if (dom.ordersTableWrap) dom.ordersTableWrap.hidden = false;
    if (dom.ordersEmpty) dom.ordersEmpty.hidden = true;
    if (dom.ordersEmptyTitle) dom.ordersEmptyTitle.textContent = ORDERS_EMPTY_TITLE;
    if (dom.ordersEmptyCopy) dom.ordersEmptyCopy.textContent = ORDERS_EMPTY_COPY;
    if (dom.ordersFootNote) dom.ordersFootNote.textContent = '';
    if (dom.archiveTbody) dom.archiveTbody.innerHTML = '';
    if (dom.archiveTableWrap) dom.archiveTableWrap.hidden = false;
    if (dom.archiveEmpty) dom.archiveEmpty.hidden = true;
    if (dom.archiveEmptyTitle) dom.archiveEmptyTitle.textContent = ARCHIVE_EMPTY_TITLE;
    if (dom.archiveEmptyCopy) dom.archiveEmptyCopy.textContent = ARCHIVE_EMPTY_COPY;
    if (dom.archiveCount) dom.archiveCount.textContent = '0 orders in History';
    if (dom.archiveFootNote) dom.archiveFootNote.textContent = '';
    if (dom.archiveRangeNote) dom.archiveRangeNote.textContent = 'Delivered and shipped orders moved from Live Orders appear here.';
    if (dom.archiveCategoryNote) dom.archiveCategoryNote.textContent = '';
    if (dom.archivePaymentNote) dom.archivePaymentNote.textContent = '';
    if (dom.customersTbody) dom.customersTbody.innerHTML = '';
    if (dom.customersTableWrap) dom.customersTableWrap.hidden = false;
    if (dom.customersEmpty) dom.customersEmpty.hidden = true;
    if (dom.customersCount) dom.customersCount.textContent = '0 customers';
    if (dom.navOrdersCount) dom.navOrdersCount.textContent = '0';
    if (dom.navArchiveCount) dom.navArchiveCount.textContent = '0';
    if (dom.navCustomersCount) dom.navCustomersCount.textContent = '0';
    if (dom.orderDrawerBody) dom.orderDrawerBody.innerHTML = '';
    if (dom.orderDrawerNumber) dom.orderDrawerNumber.textContent = '—';
    if (dom.orderDrawerTitle) dom.orderDrawerTitle.textContent = 'Order details';
    if (dom.orderDrawerKicker) {
      dom.orderDrawerKicker.textContent = 'Live Order';
      dom.orderDrawerKicker.classList.remove('is-archived');
    }
    state.ordersFilterSig = '';
    state.archiveMonthSig = '';
    state.ordersRowsSig = '';
    state.customersRowsSig = '';
    state.archiveRowsSig = '';
    state.archiveRenderedKey = '';
  }

  function resetToLogin(message, options = {}) {
    const { keepStoredSession = false } = options || {};
    if (keepStoredSession) {
      if (session) {
        try { delete session.token; } catch { /* frozen object */ }
        try { delete session.user; } catch { /* frozen object */ }
      }
      session = null;
    } else {
      clearSession();
    }
    stopAutoTimer();
    autoRefreshOptIn = false;
    state.autoRefresh = false;
    if (dom.adminAutoRefresh) dom.adminAutoRefresh.checked = false;
    clearTimeout(state.drawerHideTimer);
    state.activeOrderId = null;
    state.lastOrderTrigger = null;
    state.statusBusy = null;
    state.archiveBusy = null;
    state.deleteBusy = null;
    state.etaBusy = null;
    state.loading = false;
    state.loginBusy = false;
    state.overview = null;
    state.orders = [];
    state.archivedOrders = [];
    state.customers = [];
    state.lastSync = null;
    state.ordersStatus = 'all';
    state.ordersPayment = 'all';
    state.ordersSearch = '';
    state.archiveMonth = '';
    state.archiveMonthSig = '';
    state.customersSearch = '';
    clearTimeout(state.ordersSearchTimer);
    clearTimeout(state.customersSearchTimer);
    clearTimeout(state.catalogSearchTimer);
    state.ordersSearchTimer = null;
    state.customersSearchTimer = null;
    state.catalogSearchTimer = null;
    state.archiveMonthOptionsCache = { version: -1, keys: [] };
    state.archiveSummaryCache = { key: '', summary: null };
    state.archiveRenderedKey = '';
    state.dataVersion = 0;
    state.lastFilterAt = 0;
    state.catalogLoaded = false;
    lastCatalogSyncAt = 0;

    if (dom.orderDrawer) {
      dom.orderDrawer.classList.remove('is-open');
      dom.orderDrawer.setAttribute('aria-hidden', 'true');
      dom.orderDrawer.hidden = true;
    }
    if (dom.adminRefreshBtn) dom.adminRefreshBtn.classList.remove('is-spinning');
    if (dom.adminLivePill) {
      dom.adminLivePill.classList.remove('is-syncing', 'is-error');
      dom.adminLivePill.innerHTML = '<span class="adm-live-dot"></span>Live';
    }
    if (dom.adminSyncMeta) {
      dom.adminSyncMeta.classList.remove('is-error');
      dom.adminSyncMeta.textContent = 'Connecting…';
    }
    closeNav();
    hideError();
    resetDashboardDom();
    cancelCatalogSync();
    setSyncState('live');
    if (dom.adminSyncMeta) dom.adminSyncMeta.textContent = 'Connecting…';

    if (dom.adminApp) dom.adminApp.hidden = true;
    if (dom.adminLogin) dom.adminLogin.hidden = false;
    clearLoginInputs();
    setLoginBusy(false);
    setLoginNote(message || '');
    syncBodyScroll();
    /* Drop any admin view hash so re-entering admin.html starts at the gate. */
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch { /* file:// or sandboxed history */ }
    /* No programmatic focus here: keeping the fields blurred keeps the
       readonly autofill lock armed until a real user gesture. */
  }

  function handleAuthLost(message) {
    resetToLogin(message || 'Your admin session is no longer valid — sign in again.');
  }

  function showApp() {
    if (dom.adminLogin) dom.adminLogin.hidden = true;
    if (dom.adminApp) dom.adminApp.hidden = false;
    syncBodyScroll();
  }

  async function validatePersistedSession() {
    if (!session || (!session.token && !session.cookieSession)) return false;
    const tokenAtStart = session.token || '';
    const cookieAtStart = Boolean(session.cookieSession);
    try {
      const res = await apiRequest('/api/admin/me', { timeout: REQUEST_TIMEOUT_MS });
      if (!session || (session.token || '') !== tokenAtStart || Boolean(session.cookieSession) !== cookieAtStart) return false;
      const payload = res && res.data && typeof res.data === 'object' && !Array.isArray(res.data) ? res.data : res;
      const user = payload && payload.user && typeof payload.user === 'object' ? payload.user : null;
      if (!user || String(user.role || '').toLowerCase() !== 'admin') {
        handleAuthLost('Your saved admin session could not be verified — sign in again.');
        return false;
      }
      session = {
        token: tokenAtStart,
        user: { ...session.user, ...user, role: 'admin' },
      };
      if (cookieAtStart) session.cookieSession = true;
      saveSession();
      return true;
    } catch (error) {
      if (!session || (session.token || '') !== tokenAtStart || Boolean(session.cookieSession) !== cookieAtStart) return false;
      if (error && (error.status === 401 || error.status === 403)) {
        handleAuthLost(error.status === 403
          ? 'Admin access is required for this console — sign in with an admin account.'
          : 'Your admin session has expired — sign in again.');
        return false;
      }
      resetToLogin((error && error.message) || 'Could not verify your saved admin session. Please sign in again.', { keepStoredSession: true });
      return false;
    }
  }

  async function resumePersistedSession() {
    if (!session || (!session.token && !session.cookieSession)) restorePersistedSession();
    if (!session || (!session.token && !session.cookieSession)) {
      if (dom.adminApp) dom.adminApp.hidden = true;
      if (dom.adminLogin) dom.adminLogin.hidden = false;
      setLoginNote('');
      setLoginBusy(false);
      return;
    }
    if (dom.adminApp) dom.adminApp.hidden = true;
    if (dom.adminLogin) dom.adminLogin.hidden = false;
    setLoginNote('Verifying saved admin session…');
    const valid = await validatePersistedSession();
    if (!valid || !session) return;
    applyUser(session.user);
    setView(parseHash(), { hash: false });
    showApp();
    setLoginNote('');
    setSyncState('syncing');
    if (state.view === 'catalog') loadCatalogData({ manual: true });
    else loadDashboard();
  }

  async function handleLoginSubmit(event) {
    if (event) event.preventDefault();
    if (state.loginBusy) return;
    const emailInput = dom.adminEmail;
    const passwordInput = dom.adminPassword;
    const email = String((emailInput && emailInput.value) || '').trim().toLowerCase();
    const password = String((passwordInput && passwordInput.value) || '');

    setLoginNote('');
    if (!email) { setLoginNote('Enter your admin email address.'); if (emailInput) emailInput.focus(); return; }
    if (!EMAIL_RE.test(email)) { setLoginNote('Enter a valid admin email address.'); if (emailInput) emailInput.focus(); return; }
    if (!password) { setLoginNote('Enter your admin password.'); if (passwordInput) passwordInput.focus(); return; }

    state.loginBusy = true;
    setLoginBusy(true);
    try {
      const res = await apiRequest('/api/admin/login', {
        method: 'POST',
        auth: false,
        body: { email, password },
        timeout: 20000,
      });
      const payload = res && res.data && typeof res.data === 'object' && !Array.isArray(res.data) ? res.data : res;
      let token = '';
      if (payload && typeof payload === 'object') {
        for (const key of ['token', 'accessToken', 'access_token']) {
          if (typeof payload[key] === 'string' && payload[key].trim()) {
            token = payload[key].trim();
            break;
          }
        }
      }
      let user = payload && payload.user && typeof payload.user === 'object' ? payload.user : null;
      if (user && user.role && String(user.role).toLowerCase() !== 'admin') {
        const failure = new Error('This account is not authorised for the Admin Console.');
        failure.code = 'not_admin';
        throw failure;
      }
      if (!token) {
        /* Cookie-based admin session: the server set the cookie on the 200
           login response, so confirm the session and role via /api/admin/me. */
        const me = await apiRequest('/api/admin/me', { auth: true, timeout: 20000 });
        const mePayload = me && me.data && typeof me.data === 'object' && !Array.isArray(me.data) ? me.data : me;
        const meUser = mePayload && mePayload.user && typeof mePayload.user === 'object' ? mePayload.user : null;
        if (!meUser) {
          const failure = new Error('The server did not issue a usable admin session. Please try again.');
          failure.code = 'bad_response';
          throw failure;
        }
        user = meUser;
      } else if (!user || !user.role) {
        /* The token is real; confirm the admin profile with GET /api/admin/me
           when the login payload omitted the user object. */
        const me = await apiRequest('/api/admin/me', { auth: true, token, timeout: 20000 });
        const mePayload = me && me.data && typeof me.data === 'object' && !Array.isArray(me.data) ? me.data : me;
        if (mePayload && mePayload.user && typeof mePayload.user === 'object') user = mePayload.user;
      }
      if (!user) {
        const failure = new Error('The server returned an incomplete sign-in response. Please try again.');
        failure.code = 'bad_response';
        throw failure;
      }
      const role = String(user.role || '').toLowerCase();
      if (role !== 'admin') {
        const failure = new Error('This account is not authorised for the Admin Console.');
        failure.code = 'not_admin';
        throw failure;
      }

      session = token
        ? { token, user: { ...user, role: 'admin' } }
        : { token: '', cookieSession: true, user: { ...user, role: 'admin' } };
      saveSession();
      clearLoginInputs();
      setLoginNote('');
      applyUser(session.user);
      setView(parseHash(), { hash: false });
      showApp();
      if (state.view === 'catalog') {
        loadCatalogData({ manual: true });
      } else {
        setSyncState('syncing');
      }
      await loadDashboard();
      if (session) toast(`Signed in — welcome, ${String(session.user.full_name || 'Admin')}.`);
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) clearSession();
      let message = (error && error.message) || 'Sign-in failed — please try again.';
      if (error && (error.status === 404 || error.status === 405)) {
        message = `Admin sign-in is unavailable at this address (HTTP ${error.status}). Make sure the FAEE backend is configured for /api/admin/login, then retry.`;
      } else if (error && error.code === 'network_error') {
        message = 'Cannot reach the FAEE Admin API at /api/admin/login. Check that the backend is running or FAEE_BACKEND_URL is configured, then retry.';
      }
      setLoginNote(message);
    } finally {
      state.loginBusy = false;
      setLoginBusy(false);
    }
  }

  async function handleSignOut() {
    const token = (session && session.token) || '';
    const hadSession = Boolean(token || (session && session.cookieSession));
    if (dom.adminSignOut) dom.adminSignOut.disabled = true;
    /* Destroy local state + return to the Admin login screen immediately;
       the captured token is still sent once so the server revokes it. */
    resetToLogin('Signing out…');
    try {
      if (hadSession) {
        await apiRequest('/api/auth/logout', {
          method: 'POST', body: {}, auth: true, token: token || null, timeout: 7000,
        });
      }
    } catch { /* local session is already destroyed regardless of network */ }
    finally {
      if (dom.adminSignOut) dom.adminSignOut.disabled = false;
      if (!session) {
        clearSession();
        setLoginNote('Signed out — sign in again to access the Admin Console.');
      }
    }
  }

  /* ------------------------------------------------------------
     Resize handling for the responsive SVG charts
     ------------------------------------------------------------ */
  function handleResize() {
    clearTimeout(state.resizeTimer);
    state.resizeTimer = setTimeout(() => {
      if (!state.overview) return;
      if (state.view === 'overview') {
        renderMonthlyChart();
        renderTrendChart();
      }
    }, 140);
  }

  function observeChartHost(host, renderFn) {
    if (typeof ResizeObserver !== 'function' || !host) return;
    try {
      let lastW = 0;
      const observer = new ResizeObserver((entries) => {
        const entry = entries && entries[0];
        const w = entry && entry.contentRect ? Math.round(entry.contentRect.width) : 0;
        if (!w || Math.abs(w - lastW) < 2) return;
        lastW = w;
        if (state.view === 'overview' && state.overview) renderFn();
      });
      observer.observe(host);
    } catch { /* older browser — window resize listener still covers it */ }
  }

  /* ------------------------------------------------------------
     ETA editor keyboard + change handling (table + drawer)
     ------------------------------------------------------------ */
  function handleEtaKeydown(event) {
    const target = event.target && event.target.closest ? event.target.closest('[data-eta-input]') : null;
    if (!target) return;
    const orderId = target.getAttribute('data-eta-input');
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      saveShippingEta(orderId, target.value, target);
    } else if (event.key === 'Escape' || event.key === 'Esc') {
      event.preventDefault();
      event.stopPropagation();
      const order = findOrderEverywhere(orderId);
      if (order) target.value = String(etaDaysOf(order));
      try { target.blur(); } catch { /* ignore */ }
    }
  }

  function handleEtaChange(event) {
    const target = event.target && event.target.closest ? event.target.closest('[data-eta-input]') : null;
    if (!target || target.disabled) return;
    saveShippingEta(target.getAttribute('data-eta-input'), target.value, target);
  }

  function bindEtaEvents(container) {
    if (!container) return;
    container.addEventListener('keydown', handleEtaKeydown);
    container.addEventListener('change', handleEtaChange);
  }

  /* ------------------------------------------------------------
     Events
     ------------------------------------------------------------ */
  function bindEvents() {
    if (dom.adminLoginForm) dom.adminLoginForm.addEventListener('submit', handleLoginSubmit);
    if (dom.adminPwToggle) dom.adminPwToggle.addEventListener('click', togglePassword);
    [dom.adminEmail, dom.adminPassword].forEach((input) => {
      if (!input) return;
      input.addEventListener('input', () => {
        if (dom.adminLoginNote && dom.adminLoginNote.textContent) setLoginNote('');
      });
    });

    /* Back/forward cache restores re-validate any saved admin session with
       GET /api/admin/me before reopening the console; otherwise the login
       gate stays visible. Ordinary reloads are handled by init(). */
    window.addEventListener('pageshow', (event) => {
      const persisted = Boolean(event && event.persisted);
      if (!persisted) return;
      clearLoginInputs();
      stopAutoTimer();
      autoRefreshOptIn = false;
      state.autoRefresh = false;
      if (dom.adminAutoRefresh) dom.adminAutoRefresh.checked = false;
      resumePersistedSession();
    });

    if (dom.adminSignOut) dom.adminSignOut.addEventListener('click', handleSignOut);
    if (dom.adminRefreshBtn) {
      dom.adminRefreshBtn.addEventListener('click', () => {
        if (!session || state.loading || state.statusBusy || state.archiveBusy || state.deleteBusy || state.etaBusy) return;
        if (state.view === 'catalog') loadCatalogData({ manual: true });
        else loadDashboard();
      });
    }
    if (dom.adminRetryBtn) dom.adminRetryBtn.addEventListener('click', () => {
      if (state.view === 'catalog') loadCatalogData({ manual: true });
      else loadDashboard();
    });

    if (dom.adminAutoRefresh) {
      dom.adminAutoRefresh.checked = false;
      dom.adminAutoRefresh.addEventListener('change', () => {
        /* Only an explicit user click in this session may enable polling. */
        autoRefreshOptIn = Boolean(dom.adminAutoRefresh.checked);
        state.autoRefresh = autoRefreshOptIn;
        if (autoRefreshOptIn) startAutoTimer();
        else stopAutoTimer();
        if (session) toast(state.autoRefresh ? 'Auto refresh on — syncing every 15 seconds.' : 'Auto refresh paused.');
      });
    }

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.getAttribute('data-view')));
    });
    document.querySelectorAll('[data-goto-view]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.getAttribute('data-goto-view')));
    });
    /* hashchange reloads are disabled — navigation only happens on explicit
       clicks (setView) or sign-in. No hash-driven catalog/admin sync. */

    if (dom.adminMenuBtn) {
      dom.adminMenuBtn.setAttribute('aria-expanded', 'false');
      dom.adminMenuBtn.addEventListener('click', openNav);
    }
    if (dom.adminNavClose) dom.adminNavClose.addEventListener('click', closeNav);
    if (dom.adminSidebarBackdrop) dom.adminSidebarBackdrop.addEventListener('click', closeNav);

    /* ---- Live Orders toolbar + row actions ---- */
    if (dom.ordersStatusFilters) {
      dom.ordersStatusFilters.addEventListener('click', (event) => {
        const chip = event.target.closest('[data-status-filter]');
        if (!chip) return;
        const value = chip.getAttribute('data-status-filter');
        state.ordersStatus = value === 'all' || ORDER_STATUSES.includes(value) ? value : 'all';
        state.lastFilterAt = Date.now();
        renderOrders();
      });
    }
    if (dom.ordersPaymentFilter) {
      dom.ordersPaymentFilter.addEventListener('change', () => {
        const value = String(dom.ordersPaymentFilter.value || 'all');
        state.ordersPayment = value === 'COD' || value === 'ONLINE' ? value : 'all';
        state.lastFilterAt = Date.now();
        renderOrders();
      });
    }
    if (dom.ordersSearch) {
      dom.ordersSearch.addEventListener('input', () => {
        state.ordersSearch = String(dom.ordersSearch.value || '');
        state.lastFilterAt = Date.now();
        clearTimeout(state.ordersSearchTimer);
        state.ordersSearchTimer = setTimeout(() => {
          state.ordersSearchTimer = null;
          state.lastFilterAt = Date.now();
          renderOrders();
        }, SEARCH_DEBOUNCE_MS);
      });
    }
    if (dom.ordersTbody) {
      dom.ordersTbody.addEventListener('click', (event) => {
        if (event.target.closest('a')) return;
        if (event.target.closest('.adm-eta')) return;
        const advanceBtn = event.target.closest('[data-quick-advance]');
        if (advanceBtn) {
          event.stopPropagation();
          if (advanceBtn.disabled) return;
          updateOrderStatus(advanceBtn.getAttribute('data-quick-advance'), advanceBtn.getAttribute('data-next-status'));
          return;
        }
        const archBtn = event.target.closest('[data-archive-toggle]');
        if (archBtn) {
          event.stopPropagation();
          if (archBtn.disabled) return;
          toggleArchive(archBtn.getAttribute('data-archive-toggle'), archBtn.getAttribute('data-archive-next') === '1');
          return;
        }
        const openBtn = event.target.closest('[data-order-open]');
        if (openBtn) {
          event.stopPropagation();
          openOrder(openBtn.getAttribute('data-order-open'));
          return;
        }
        const row = event.target.closest('tr[data-order-row]');
        if (row) openOrder(row.getAttribute('data-order-row'));
      });
      bindEtaEvents(dom.ordersTbody);
    }

    /* ---- History / Monthly Summary toolbar + row actions ---- */
    if (dom.archiveMonthSelect) {
      dom.archiveMonthSelect.addEventListener('change', () => {
        const value = String(dom.archiveMonthSelect.value || 'all');
        state.archiveMonth = value === 'all' ? 'all' : value;
        state.lastFilterAt = Date.now();
        renderArchiveView();
      });
    }
    if (dom.archiveRefreshBtn) {
      dom.archiveRefreshBtn.addEventListener('click', () => { refreshArchive(); });
    }
    if (dom.archiveTbody) {
      dom.archiveTbody.addEventListener('click', (event) => {
        if (event.target.closest('a')) return;
        const delBtn = event.target.closest('[data-permanent-delete]');
        if (delBtn) {
          event.stopPropagation();
          if (delBtn.disabled) return;
          deleteOrderPermanently(delBtn.getAttribute('data-permanent-delete'));
          return;
        }
        const archBtn = event.target.closest('[data-archive-toggle]');
        if (archBtn) {
          event.stopPropagation();
          if (archBtn.disabled) return;
          toggleArchive(archBtn.getAttribute('data-archive-toggle'), archBtn.getAttribute('data-archive-next') === '1');
          return;
        }
        const openBtn = event.target.closest('[data-order-open]');
        if (openBtn) {
          event.stopPropagation();
          openOrder(openBtn.getAttribute('data-order-open'));
          return;
        }
        const row = event.target.closest('tr[data-archive-row]');
        if (row) openOrder(row.getAttribute('data-archive-row'));
      });
    }

    if (dom.customersSearch) {
      dom.customersSearch.addEventListener('input', () => {
        state.customersSearch = String(dom.customersSearch.value || '');
        state.lastFilterAt = Date.now();
        clearTimeout(state.customersSearchTimer);
        state.customersSearchTimer = setTimeout(() => {
          state.customersSearchTimer = null;
          state.lastFilterAt = Date.now();
          renderCustomers();
        }, SEARCH_DEBOUNCE_MS);
      });
    }

    /* ---- Drawer ---- */
    if (dom.orderDrawerClose) dom.orderDrawerClose.addEventListener('click', () => closeDrawer());
    if (dom.orderDrawerBackdrop) dom.orderDrawerBackdrop.addEventListener('click', () => closeDrawer());
    if (dom.orderDrawerBody) {
      dom.orderDrawerBody.addEventListener('click', (event) => {
        const statusBtn = event.target.closest('[data-status-set]');
        if (statusBtn) {
          if (statusBtn.disabled || !state.activeOrderId) return;
          updateOrderStatus(state.activeOrderId, statusBtn.getAttribute('data-status-set'));
          return;
        }
        const delBtn = event.target.closest('[data-permanent-delete]');
        if (delBtn) {
          if (delBtn.disabled) return;
          const id = delBtn.getAttribute('data-permanent-delete') || state.activeOrderId;
          deleteOrderPermanently(id);
          return;
        }
        const archBtn = event.target.closest('[data-archive-toggle]');
        if (archBtn) {
          if (archBtn.disabled) return;
          const id = archBtn.getAttribute('data-archive-toggle') || state.activeOrderId;
          toggleArchive(id, archBtn.getAttribute('data-archive-next') === '1');
          return;
        }
        const etaBtn = event.target.closest('[data-eta-save]');
        if (etaBtn) {
          if (etaBtn.disabled) return;
          const id = etaBtn.getAttribute('data-eta-save') || state.activeOrderId;
          const input = dom.orderDrawerBody.querySelector(`[data-eta-input="${id}"]`) || dom.orderDrawerBody.querySelector('[data-eta-input]');
          if (input) saveShippingEta(id, input.value, input);
        }
      });
      bindEtaEvents(dom.orderDrawerBody);
    }

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' && event.key !== 'Esc') return;
      if (state.activeOrderId) { event.preventDefault(); closeDrawer(); return; }
      if (state.navOpen) { event.preventDefault(); closeNav(); return; }
      const active = document.activeElement;
      if (active && active === dom.ordersSearch && active.value) {
        active.value = '';
        state.ordersSearch = '';
        clearTimeout(state.ordersSearchTimer);
        state.ordersSearchTimer = null;
        renderOrders();
      } else if (active && active === dom.customersSearch && active.value) {
        active.value = '';
        state.customersSearch = '';
        clearTimeout(state.customersSearchTimer);
        state.customersSearchTimer = null;
        renderCustomers();
      }
    });

    /* visibilitychange/focus sync triggers are disabled: returning to the tab
       must not re-fetch catalog, orders or dashboard data. */

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
  }

  function stopAutoTimer() {
    if (autoRefreshTimer != null) {
      window.clearInterval(autoRefreshTimer);
      autoRefreshTimer = null;
    }
  }

  function startAutoTimer() {
    stopAutoTimer();
    if (!autoRefreshOptIn) return;
    autoRefreshTimer = window.setInterval(() => {
      /* Opt-in polling only: never overlaps an in-flight request and pauses
         while any drawer/modal is open or the tab is hidden. */
      if (isPollingBlocked()) return;
      if (state.view === 'catalog') loadCatalogData({ manual: false });
      else loadDashboard();
    }, AUTO_REFRESH_MS);
  }

  function init() {
    DOM_IDS.forEach((id) => { dom[id] = byId(id); });
    Object.keys(MARKUP_KEYS).forEach((key) => {
      const el = dom[MARKUP_KEYS[key]];
      initialMarkup[key] = el ? el.innerHTML : '';
    });

    /* Startup never purges valid faee_admin_token / faee_admin_session keys.
       A persisted session is reopened only after /api/admin/me validates it. */
    session = null;
    clearLoginInputs();

    state.autoRefresh = false;
    autoRefreshOptIn = false;
    stopAutoTimer();
    if (dom.adminAutoRefresh) dom.adminAutoRefresh.checked = false;
    if (dom.ordersPaymentFilter) dom.ordersPaymentFilter.value = 'all';

    bindEvents();
    observeChartHost(dom.chartTrend, renderTrendChart);
    observeChartHost(dom.chartMonthly, renderMonthlyChart);

    if (dom.adminApp) dom.adminApp.hidden = true;
    if (dom.adminLogin) dom.adminLogin.hidden = false;
    setSyncState('live');
    if (dom.adminSyncMeta) dom.adminSyncMeta.textContent = 'Connecting…';
    setLoginNote('');
    setLoginBusy(false);
    resumePersistedSession();
  }

  /* ------------------------------------------------------------
     CATALOG / STOREFRONT MANAGER
     Full CRUD over all 8 collections + New In, with versioned
     backups and one-click restore. All writes require role: "admin"
     (already enforced by the server on /api/admin/catalog/*).
     ------------------------------------------------------------ */

  /* ---- Catalog helpers ------------------------------------------------ */
  function catalogCategoryLabel(key) {
    const hit = CATALOG_CATEGORIES.find((c) => c.key === key);
    return hit ? hit.label : key || '—';
  }

  /* Editor options — always keep the 8 real DB categories. */
  function catalogCategoryOptions(selectedKey = 'all') {
    return [
      `<option value="all"${selectedKey === 'all' ? ' selected' : ''}>All Collections</option>`,
      ...CATALOG_CATEGORIES.map((c) => `<option value="${esc(c.key)}"${selectedKey === c.key ? ' selected' : ''}>${esc(c.label)}</option>`),
    ].join('');
  }

  function catalogSubcategoryOptions(categoryKey, selected = '') {
    const base = CATALOG_SUBCATEGORIES[categoryKey] || [];
    const list = [];
    base.forEach((name) => { if (name && !list.includes(name)) list.push(name); });
    catalogSourceList().forEach((p) => {
      if (!p || p.category !== categoryKey || !p.subcategory) return;
      const name = canonicalSubcategoryLabel(p.subcategory);
      if (name && !list.includes(name)) list.push(name);
    });
    const wanted = canonicalSubcategoryLabel(selected);
    if (wanted && !list.includes(wanted)) list.push(wanted);
    return [
      `<option value=""${!wanted ? ' selected' : ''}>Select sub-category</option>`,
      ...list.map((name) => `<option value="${esc(name)}"${name === wanted ? ' selected' : ''}>${esc(name)}</option>`),
    ].join('');
  }

  function syncCatalogProductSubcategory(selected = '') {
    if (!dom.catalogProductSubcategory) return;
    const category = dom.catalogProductCategory ? String(dom.catalogProductCategory.value || '') : '';
    const wanted = canonicalSubcategoryLabel(selected);
    dom.catalogProductSubcategory.innerHTML = catalogSubcategoryOptions(category, wanted);
    const match = Array.from(dom.catalogProductSubcategory.options || []).find((opt) => opt.value === wanted);
    dom.catalogProductSubcategory.value = match ? wanted : '';
  }

  function catalogSeasonOptions(selectedSeason = 'all') {
    return [
      `<option value="all"${selectedSeason === 'all' ? ' selected' : ''}>All Seasons</option>`,
      ...CATALOG_SEASONS.map((s) => `<option value="${esc(s)}"${selectedSeason === s ? ' selected' : ''}>${esc(s)}</option>`),
    ].join('');
  }

  /* Toolbar filter options — curated storefront collections + virtual New In. */
  function catalogFilterCategoryOptions(selectedKey = 'all') {
    const current = selectedKey === 'all' || CATALOG_FILTER_COLLECTIONS.some((c) => c.key === selectedKey) ? selectedKey : 'all';
    return [
      `<option value="all"${current === 'all' ? ' selected' : ''}>All Collections</option>`,
      ...CATALOG_FILTER_COLLECTIONS.map((c) => `<option value="${esc(c.key)}"${current === c.key ? ' selected' : ''}>${esc(c.label)}</option>`),
    ].join('');
  }

  function catalogFilterSeasonOptions(selectedSeason = 'all') {
    const current = selectedSeason === 'all' || CATALOG_FILTER_SEASONS.includes(selectedSeason) ? selectedSeason : 'all';
    return [
      `<option value="all"${current === 'all' ? ' selected' : ''}>All Seasons</option>`,
      ...CATALOG_FILTER_SEASONS.map((s) => `<option value="${esc(s)}"${current === s ? ' selected' : ''}>${esc(s)}</option>`),
    ].join('');
  }

  function normalizeCatalogFilterCategory(value) {
    const key = String(value || 'all');
    if (key === 'all' || CATALOG_FILTER_COLLECTIONS.some((c) => c.key === key)) return key;
    return 'all';
  }

  function catalogMatchesCategory(product, category) {
    if (!product) return false;
    if (category === 'all') return true;
    if (category === 'new_in') return Boolean(product.new_in);
    return product.category === category;
  }

  function catalogSourceList() {
    if (Array.isArray(state.catalogAll)) return state.catalogAll;
    return Array.isArray(state.catalog) ? state.catalog : [];
  }

  function findCatalogProduct(id) {
    if (!id) return null;
    const all = catalogSourceList();
    return all.find((p) => p && p.id === id)
      || (state.catalog || []).find((p) => p && p.id === id)
      || null;
  }

  function catalogFilteredProducts(overrides = {}) {
    const filter = Object.assign({}, state.catalogFilter || {}, overrides);
    const category = normalizeCatalogFilterCategory(filter.category);
    const { season, search } = filter;
    const rawSearch = String(search || '').trim().slice(0, 100);
    const q = rawSearch.length >= 2
      ? rawSearch.replace(/[%_,()]/g, ' ').trim().replace(/\s+/g, ' ').toLowerCase()
      : '';
    return catalogSourceList().filter((p) => {
      if (!p) return false;
      if (!catalogMatchesCategory(p, category)) return false;
      if (season !== 'all' && p.season !== season) return false;
      if (q.length >= 2) {
        const hay = [p.name, p.sku, p.description, canonicalSubcategoryLabel(p.subcategory)].map((v) => String(v || '').toLowerCase());
        if (!hay.some((field) => field.includes(q))) return false;
      }
      return true;
    });
  }

  function applyCatalogLocalView() {
    const filtered = catalogFilteredProducts();
    const pageSize = Math.max(1, Number(state.catalogPageSize) || CATALOG_PAGE_SIZE_DEFAULT);
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    const page = Math.min(Math.max(1, Number(state.catalogPage) || 1), pages);
    state.catalogPage = page;
    state.catalogPages = pages;
    state.catalogTotal = filtered.length;
    const start = (page - 1) * pageSize;
    state.catalog = filtered.slice(start, start + pageSize);
    state.catalogCounts = null;
    return filtered;
  }

  /* Live per-chip counts, computed in memory from the cached full catalog. */
  function catalogCategoryCounts() {
    const counts = { all: 0, new_in: 0 };
    CATALOG_FILTER_COLLECTIONS.forEach((c) => { counts[c.key] = 0; });
    const base = catalogFilteredProducts({ category: 'all' });
    counts.all = base.length;
    base.forEach((p) => {
      if (!p) return;
      if (Object.prototype.hasOwnProperty.call(counts, p.category)) counts[p.category] += 1;
      if (p.new_in) counts.new_in += 1;
    });
    return counts;
  }

  function catalogQueryString() {
    const f = state.catalogFilter || {};
    const params = new URLSearchParams();
    params.set('page', String(Math.max(1, Number(state.catalogPage) || 1)));
    params.set('limit', String(state.catalogPageSize));
    const category = normalizeCatalogFilterCategory(f.category);
    if (category === 'new_in') params.set('new_in', 'true');
    else if (category !== 'all') params.set('category', category);
    const season = String(f.season || 'all');
    if (season !== 'all' && CATALOG_FILTER_SEASONS.includes(season)) params.set('season', season);
    const q = String(f.search || '').trim();
    if (q.length >= 2) params.set('search', q);
    return params.toString();
  }

  function queueCatalogFetch(delay = 0) {
    if (state.catalogSearchTimer) {
      clearTimeout(state.catalogSearchTimer);
      state.catalogSearchTimer = null;
    }
    const run = () => {
      state.catalogSearchTimer = null;
      if (state.view !== 'catalog') return;
      /* If a filter change arrives while another page is still loading, keep
         the latest query queued so the table always settles on it. */
      if (syncPromise || state.catalogLoading || state.catalogSyncing) {
        catalogReloadPending = true;
        return;
      }
      loadCatalogData({ manual: true });
    };
    if (delay > 0) state.catalogSearchTimer = setTimeout(run, delay);
    else run();
  }

  function catalogSortByNewest(list) {
    return list.slice().sort((a, b) => (Date.parse(b && b.created_at) || 0) - (Date.parse(a && a.created_at) || 0));
  }

  /* ---- Last-known-good catalog cache (localStorage) ------------------- */
  function readCatalogCache() {
    try {
      const raw = localStorage.getItem(CATALOG_LKG_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.products)) return null;
      return parsed;
    } catch { return null; }
  }

  function writeCatalogCache(products, total) {
    try {
      const list = Array.isArray(products) ? products.filter(Boolean) : [];
      localStorage.setItem(CATALOG_LKG_KEY, JSON.stringify({
        saved_at: new Date().toISOString(),
        total: Number.isFinite(Number(total)) ? Math.max(Number(total) || 0, list.length) : list.length,
        products: list,
      }));
    } catch { /* private mode / quota — cache is best-effort */ }
  }

  function hydrateCatalogFromCache() {
    const cached = readCatalogCache();
    if (!cached || !cached.products.length) return false;
    const list = catalogSortByNewest(cached.products.map(shapeCatalogProduct).filter(Boolean));
    if (!list.length) return false;
    state.catalogAll = list;
    state.catalogFullTotal = Math.max(Number(cached.total) || 0, list.length);
    applyCatalogLocalView();
    return true;
  }

  /* ---- Catalog API ---------------------------------------------------- */
  /* Single-flight guard: concurrent callers share the active request and
     every request is bound to an AbortController so it can be cancelled when
     the view changes, the session ends, or a mutation forces a fresh read.
     The full catalog is cached once (all pages, limit 200) so category pills,
     dropdowns and search filter locally in memory without re-fetching. */
  async function fetchCatalog(options = {}) {
    if (!session) return null;
    const { force = false } = options || {};
    if (catalogFetchInFlight) {
      if (!force) return catalogFetchInFlight;
      if (catalogFetchController) {
        try { catalogFetchController.abort(); } catch { /* ignore */ }
      }
      catalogFetchInFlight = null;
      catalogFetchController = null;
    }
    const controller = new AbortController();
    catalogFetchController = controller;
    const request = (async () => {
      try {
        const pageLimit = 200;
        const fetchPage = (page) => apiRequest(`/api/admin/catalog?page=${page}&limit=${pageLimit}`, {
          timeout: CATALOG_TIMEOUT_MS,
          signal: controller.signal,
        });
        const firstRes = await fetchPage(1);
        if (controller.signal.aborted) return null;
        if (firstRes && Array.isArray(firstRes.category_definitions)) {
          state.catalogCategories = firstRes.category_definitions;
        }
        const metaOf = (res) => (res && res.meta && typeof res.meta === 'object' ? res.meta : {});
        const listOf = (res) => {
          if (!res) return null;
          if (Array.isArray(res.data)) return res.data;
          if (res.data && Array.isArray(res.data.products)) return res.data.products;
          return null;
        };
        const firstMeta = metaOf(firstRes);
        const firstList = listOf(firstRes);
        const hasTotal = Number.isFinite(Number(firstMeta.total));
        const totalReported = hasTotal ? Math.max(0, Number(firstMeta.total)) : null;
        const totalPages = Number.isFinite(Number(firstMeta.pages))
          ? Math.min(1000, Math.max(1, Math.floor(Number(firstMeta.pages))))
          : 1;
        if (firstList) {
          let nextList = firstList.map(shapeCatalogProduct).filter(Boolean);
          for (let page = 2; page <= totalPages; page += 1) {
            const pageRes = await fetchPage(page);
            if (controller.signal.aborted) return null;
            const part = listOf(pageRes);
            if (!part || !part.length) break;
            nextList = nextList.concat(part.map(shapeCatalogProduct).filter(Boolean));
          }
          const seen = new Set();
          nextList = catalogSortByNewest(nextList.filter((p) => {
            if (!p || !p.id || seen.has(p.id)) return false;
            seen.add(p.id);
            return true;
          }));
          /* Never wipe rendered rows because a background read came back empty
             without pagination metadata; a real empty catalog still renders. */
          const hasMeta = hasTotal || totalPages > 1;
          const keepExisting = nextList.length === 0 && catalogSourceList().length > 0 && !hasMeta;
          if (!keepExisting) {
            state.catalogAll = nextList;
            state.catalogError = '';
            state.catalogOffline = false;
            state.catalogFullTotal = totalReported !== null ? Math.max(totalReported, nextList.length) : nextList.length;
            if (firstMeta.capacity && typeof firstMeta.capacity === 'object') state.catalogCapacity = firstMeta.capacity;
            if (!firstMeta.degraded) writeCatalogCache(state.catalogAll, state.catalogFullTotal);
            applyCatalogLocalView();
            state.catalogLoaded = true;
          } else {
            state.catalogError = 'Catalog sync returned no products — keeping the current catalog.';
            state.catalogOffline = false;
          }
        }
        renderNavCounts();
        return firstRes;
      } catch (error) {
        if (isAbortError(error) || controller.signal.aborted) return null;
        if (error && (error.status === 401 || error.status === 403)) {
          handleAuthLost('Your admin session has expired — sign in again to manage the catalog.');
          return null;
        }
        throw error;
      } finally {
        if (catalogFetchController === controller) catalogFetchController = null;
        if (catalogFetchInFlight === request) catalogFetchInFlight = null;
      }
    })();
    catalogFetchInFlight = request;
    return request;
  }

  function shapeCatalogProduct(row) {
    if (!row || typeof row !== 'object') return null;
    const id = row.id != null ? String(row.id) : '';
    if (!id) return null;

    const category = CATALOG_CATEGORIES.some((c) => c.key === row.category) ? row.category : 'accessories';

    const rawPrice = Number(row.price);
    const price = Number.isFinite(rawPrice) && rawPrice >= 0 ? round2(rawPrice) : 0;

    const rawCompare = row.compare_at_price;
    const compareNum = rawCompare === null || rawCompare === undefined || rawCompare === '' ? NaN : Number(rawCompare);
    const compareAtPrice = Number.isFinite(compareNum) && compareNum >= 0 ? round2(compareNum) : null;

    const rawStock = Number(row.stock);
    const stock = Number.isFinite(rawStock) && rawStock >= 0 ? Math.floor(rawStock) : 0;

    const sizes = Array.isArray(row.sizes)
      ? row.sizes.map((s) => String(s == null ? '' : s).trim()).filter(Boolean)
      : [];

    const images = (Array.isArray(row.images) ? row.images : [])
      .map((url) => safeImage(url))
      .filter(Boolean);
    const imageUrl = safeImage(row.image_url) || images[0] || null;
    if (imageUrl && !images.includes(imageUrl)) images.unshift(imageUrl);

    const isActiveRaw = row.is_active;
    const isActive = !(isActiveRaw === false || isActiveRaw === 0 || isActiveRaw === 'false' || isActiveRaw === '0');

    const name = row.name != null ? String(row.name).trim() : '';

    return {
      id,
      sku: row.sku != null ? String(row.sku) : '',
      name: name || 'Untitled piece',
      description: row.description != null ? String(row.description) : '',
      category,
      category_label: catalogCategoryLabel(category),
      subcategory: row.subcategory != null ? String(row.subcategory) : '',
      price,
      compare_at_price: compareAtPrice,
      currency: row.currency ? String(row.currency) : 'AED',
      stock,
      sizes,
      image_url: imageUrl,
      images,
      season: row.season ? String(row.season) : 'All-Season',
      new_in: Boolean(row.new_in),
      is_active: isActive,
      created_at: row.created_at || null,
      updated_at: row.updated_at || null,
    };
  }

  function buildOptimisticCatalogProduct(payload, previous = null, tempId = '') {
    const base = previous && typeof previous === 'object' ? previous : {};
    const source = payload && typeof payload === 'object' ? payload : {};
    const pick = (key, fallback) => (source[key] !== undefined ? source[key] : fallback);
    const categoryRaw = pick('category', base.category || 'accessories');
    const category = CATALOG_CATEGORIES.some((c) => c.key === categoryRaw) ? categoryRaw : 'accessories';
    const priceRaw = Number(pick('price', base.price));
    const price = Number.isFinite(priceRaw) && priceRaw >= 0 ? round2(priceRaw) : 0;
    const compareRaw = pick('compare_at_price', base.compare_at_price);
    const compareNum = compareRaw === null || compareRaw === undefined || compareRaw === '' ? NaN : Number(compareRaw);
    const compareAtPrice = Number.isFinite(compareNum) && compareNum >= 0 ? round2(compareNum) : null;
    const stockRaw = Number(pick('stock', base.stock));
    const stock = Number.isFinite(stockRaw) && stockRaw >= 0 ? Math.floor(stockRaw) : 0;
    const rawSizes = pick('sizes', base.sizes);
    const sizes = Array.isArray(rawSizes)
      ? rawSizes.map((s) => String(s == null ? '' : s).trim()).filter(Boolean)
      : (rawSizes ? String(rawSizes).split(',').map((s) => s.trim()).filter(Boolean) : []);
    const rawImages = pick('images', base.images);
    const images = (Array.isArray(rawImages) ? rawImages : []).map((url) => safeImage(url)).filter(Boolean);
    const imageUrl = safeImage(pick('image_url', base.image_url)) || images[0] || null;
    if (imageUrl && !images.includes(imageUrl)) images.unshift(imageUrl);
    const nowIso = new Date().toISOString();
    return {
      id: previous && previous.id ? previous.id : (source.id ? String(source.id) : tempId),
      sku: pick('sku', base.sku || '') != null ? String(pick('sku', base.sku || '')) : '',
      name: String(pick('name', base.name || '')).trim() || 'Untitled piece',
      description: pick('description', base.description || '') != null ? String(pick('description', base.description || '')) : '',
      category,
      category_label: catalogCategoryLabel(category),
      subcategory: pick('subcategory', base.subcategory || '') != null ? String(pick('subcategory', base.subcategory || '')) : '',
      price,
      compare_at_price: compareAtPrice,
      currency: base.currency ? String(base.currency) : 'AED',
      stock,
      sizes,
      image_url: imageUrl,
      images,
      season: pick('season', base.season || 'All-Season') ? String(pick('season', base.season || 'All-Season')) : 'All-Season',
      new_in: Boolean(pick('new_in', base.new_in)),
      is_active: pick('is_active', base.is_active !== false) !== false,
      created_at: previous && previous.created_at ? previous.created_at : nowIso,
      updated_at: nowIso,
    };
  }

  /* ---- Backup Storage status / actions ------------------------------- */
  async function fetchCatalogBackupStatus() {
    if (!session) return null;
    state.catalogBackupLoading = true;
    if (state.catalogBackupOpen) renderCatalogBackupDrawer();
    try {
      const res = await apiRequest('/api/admin/catalog/backup', { timeout: CATALOG_TIMEOUT_MS });
      state.catalogBackupStatus = res && res.data && typeof res.data === 'object' ? res.data : null;
      state.catalogBackupError = '';
      return state.catalogBackupStatus;
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) {
        handleAuthLost('Your admin session has expired — sign in again.');
        return null;
      }
      state.catalogBackupError = (error && error.message) || 'Saved products could not be loaded.';
      return null;
    } finally {
      state.catalogBackupLoading = false;
      if (state.catalogBackupOpen) renderCatalogBackupDrawer();
    }
  }

  function refreshCatalogBackupInfo() {
    if (!session) return;
    fetchCatalogBackupStatus();
  }

  async function restoreLatestBackup() {
    if (!session || state.catalogBusy) return;
    const saved = (state.catalogBackupStatus && Array.isArray(state.catalogBackupStatus.saved_products))
      ? state.catalogBackupStatus.saved_products
      : [];
    let confirmed = false;
    try {
      confirmed = window.confirm(
        'Restore all saved products to your store?\n\n'
        + `This adds all ${saved.length || 'saved'} products in Backup Storage back to your live catalog and website.\n`
        + 'Products already on your website stay as they are.\n\n'
        + 'Proceed?'
      );
    } catch { confirmed = false; }
    if (!confirmed) return;

    state.catalogBusy = { restoring: true };
    renderCatalogBackupDrawer();
    renderCatalog();
    try {
      const res = await apiRequest('/api/admin/catalog/restore/latest', { method: 'POST', timeout: CATALOG_TIMEOUT_MS });
      const d = res && res.data ? res.data : {};
      const restored = Number.isFinite(Number(d.restored)) ? Number(d.restored) : Number(d.product_count || 0) || 0;
      toast((res && res.message) || `All ${restored} saved products restored to your store.`);
      await fetchCatalog({ force: true });
      await fetchCatalogBackupStatus();
      if (state.view === 'catalog') {
        hideError();
        setSyncState('live');
      }
    } catch (error) {
      if (isAbortError(error)) return;
      if (error && (error.status === 401 || error.status === 403)) {
        state.catalogBusy = null;
        handleAuthLost('Your admin session has expired — sign in again.');
        return;
      }
      toast((error && error.message) || 'Restore failed. Please try again.', true);
    } finally {
      state.catalogBusy = null;
      renderCatalogBackupDrawer();
      renderCatalog();
    }
  }

  async function restoreBackupStorageItem(productId) {
    if (!session || state.catalogBusy) return;
    const saved = (state.catalogBackupStatus && Array.isArray(state.catalogBackupStatus.saved_products))
      ? state.catalogBackupStatus.saved_products
      : [];
    const item = saved.find((p) => p && p.id === productId);
    if (!item) return;

    let confirmed = false;
    try {
      confirmed = window.confirm(
        `Restore "${item.name}" to your store?\n\n`
        + 'This adds the product back to your live catalog and website.'
      );
    } catch { confirmed = false; }
    if (!confirmed) return;

    state.catalogBusy = { restoring: true, id: productId };
    renderCatalogBackupDrawer();
    try {
      const res = await apiRequest(`/api/admin/catalog/backup/storage/${encodeURIComponent(productId)}/restore`, {
        method: 'POST',
        timeout: CATALOG_TIMEOUT_MS,
      });
      toast((res && res.message) || `"${item.name}" restored to your store.`);
      await fetchCatalog({ force: true });
      await fetchCatalogBackupStatus();
      if (state.view === 'catalog') {
        hideError();
        setSyncState('live');
      }
    } catch (error) {
      if (isAbortError(error)) return;
      if (error && (error.status === 401 || error.status === 403)) {
        state.catalogBusy = null;
        handleAuthLost('Your admin session has expired — sign in again.');
        return;
      }
      toast((error && error.message) || 'Restore failed. Please try again.', true);
    } finally {
      state.catalogBusy = null;
      renderCatalogBackupDrawer();
      renderCatalog();
    }
  }

  async function removeBackupStorageItem(productId) {
    if (!session || state.catalogBusy) return;
    const saved = (state.catalogBackupStatus && Array.isArray(state.catalogBackupStatus.saved_products))
      ? state.catalogBackupStatus.saved_products
      : [];
    const item = saved.find((p) => p && p.id === productId);
    if (!item) return;

    let confirmed = false;
    try {
      confirmed = window.confirm(
        `Remove "${item.name}" from Backup Storage?\n\n`
        + 'This only removes the saved copy. The product on your website will not be changed.'
      );
    } catch { confirmed = false; }
    if (!confirmed) return;

    state.catalogBusy = { removing: true, id: productId };
    renderCatalogBackupDrawer();
    try {
      const res = await apiRequest(`/api/admin/catalog/backup/storage/${encodeURIComponent(productId)}`, {
        method: 'DELETE',
        timeout: CATALOG_TIMEOUT_MS,
      });
      toast((res && res.message) || `"${item.name}" removed from Backup Storage. Your website was not changed.`);
      await fetchCatalogBackupStatus();
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) {
        state.catalogBusy = null;
        handleAuthLost('Your admin session has expired — sign in again.');
        return;
      }
      toast((error && error.message) || 'Could not remove the saved copy. Please try again.', true);
    } finally {
      state.catalogBusy = null;
      renderCatalogBackupDrawer();
    }
  }

  /* Builds multipart/form-data for product create/update when a newly chosen
     image must be uploaded atomically with the product. The backend saves the
     file to uploads/ (or object storage), mirrors it to Backup Storage and
     returns the product with its final image_url. */
  function buildCatalogProductFormData(payload, pendingImage) {
    const fd = new FormData();
    const append = (key, value) => {
      if (value === undefined) return;
      fd.append(key, value == null ? '' : String(value));
    };
    append('name', payload.name);
    append('category', payload.category);
    append('season', payload.season);
    append('price', payload.price);
    append('compare_at_price', payload.compare_at_price == null ? '' : payload.compare_at_price);
    append('stock', payload.stock);
    append('sizes', JSON.stringify(Array.isArray(payload.sizes) ? payload.sizes : []));
    append('description', payload.description);
    append('new_in', payload.new_in ? 'true' : 'false');
    append('is_active', payload.is_active ? 'true' : 'false');
    if (payload.sku !== undefined) append('sku', payload.sku);
    if (payload.subcategory !== undefined) append('subcategory', payload.subcategory);
    if (payload.id) append('id', payload.id);
    /* image_url is intentionally omitted: the uploaded file is authoritative. */
    const file = pendingImage.uploadFile || pendingImage.originalFile;
    const filename = pendingImage.uploadName || 'product-image.jpg';
    fd.append('image', file, filename);
    return fd;
  }

  async function saveCatalogProduct(payload, pendingImage = null) {
    if (!session) return false;
    const isNew = !payload.id;
    const hasImageUpload = Boolean(pendingImage && pendingImage.uploadFile);
    clearCatalogFormError();

    const priorList = catalogSourceList();
    const previousProduct = isNew ? null : findCatalogProduct(payload.id);
    const tempId = isNew
      ? `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      : String(payload.id);
    const optimistic = buildOptimisticCatalogProduct(payload, previousProduct, tempId);
    const optimisticId = optimistic.id;

    /* Optimistic UI: update the cached catalog and DOM before the request. */
    if (isNew) {
      state.catalogPage = 1;
      state.catalogAll = catalogSortByNewest([optimistic, ...priorList]);
      state.catalogFullTotal = Math.max((Number(state.catalogFullTotal) || 0) + 1, state.catalogAll.length);
    } else {
      state.catalogAll = priorList.map((p) => (p && p.id === optimisticId ? optimistic : p));
      state.catalogFullTotal = Math.max(Number(state.catalogFullTotal) || 0, state.catalogAll.length);
    }
    state.catalogEditing = null;
    applyCatalogLocalView();
    writeCatalogCache(state.catalogAll, state.catalogFullTotal);
    renderCatalog();

    const rollbackOptimistic = () => {
      if (isNew) {
        state.catalogAll = catalogSourceList().filter((p) => p && p.id !== tempId);
        state.catalogFullTotal = Math.max(
          state.catalogAll.length,
          Math.max(0, (Number(state.catalogFullTotal) || 0) - 1),
        );
      } else {
        const restoreProduct = previousProduct || optimistic;
        state.catalogAll = catalogSourceList().map((p) => (p && p.id === optimisticId ? restoreProduct : p));
      }
      if (state.catalogEditing === optimisticId || state.catalogEditing === tempId) state.catalogEditing = null;
      applyCatalogLocalView();
      writeCatalogCache(state.catalogAll, state.catalogFullTotal);
      renderCatalog();
    };

    /* Background sync — the UI stays interactive while this settles. */
    void (async () => {
      try {
        let res;
        if (hasImageUpload) {
          const formData = buildCatalogProductFormData(payload, pendingImage);
          const requestOptions = {
            method: isNew ? 'POST' : 'PUT',
            body: formData,
            timeout: CATALOG_UPLOAD_TIMEOUT_MS,
          };
          res = isNew
            ? await apiRequest('/api/admin/catalog', requestOptions)
            : await apiRequest(`/api/admin/catalog/${encodeURIComponent(payload.id)}`, requestOptions);
        } else {
          const requestOptions = { method: isNew ? 'POST' : 'PUT', body: payload, timeout: CATALOG_TIMEOUT_MS };
          res = isNew
            ? await apiRequest('/api/admin/catalog', requestOptions)
            : await apiRequest(`/api/admin/catalog/${encodeURIComponent(payload.id)}`, requestOptions);
        }

        if (res && res.data) {
          const product = shapeCatalogProduct(res.data);
          if (!product) throw new Error('The server returned an unexpected product response.');
          if (res.capacity && typeof res.capacity === 'object') state.catalogCapacity = res.capacity;
          if (isNew) {
            const hasTemp = catalogSourceList().some((p) => p && p.id === tempId);
            state.catalogAll = hasTemp
              ? catalogSourceList().map((p) => (p && p.id === tempId ? product : p))
              : catalogSortByNewest([product, ...catalogSourceList()]);
            state.catalogAll = state.catalogAll.filter((p, index, arr) => p && arr.findIndex((q) => q && q.id === p.id) === index);
            state.catalogFullTotal = Math.max(Number(state.catalogFullTotal) || 0, state.catalogAll.length);
          } else {
            state.catalogAll = catalogSourceList().map((p) => (p && p.id === product.id ? product : p));
          }
          state.catalogEditing = null;
          const backupNote = res.backup && res.backup.stored === false ? ' Saved copy could not be confirmed.' : '';
          const imageNote = hasImageUpload ? ' Image saved.' : '';
          toast(isNew
            ? `"${product.name}" added to the catalog.${imageNote}${backupNote}`
            : `"${product.name}" updated.${imageNote}${backupNote}`, Boolean(backupNote));
          writeCatalogCache(state.catalogAll, state.catalogFullTotal);
          clearCatalogFormError();
          applyCatalogLocalView();
          renderCatalog();
          if (state.view === 'catalog') {
            hideError();
            setSyncState('live');
          }
          refreshCatalogBackupInfo();
          return;
        }
        const emptyMsg = 'The product could not be saved. Please try again.';
        rollbackOptimistic();
        showCatalogFormError(emptyMsg);
        toast(emptyMsg, true);
      } catch (error) {
        if (isAbortError(error)) {
          rollbackOptimistic();
          return;
        }
        rollbackOptimistic();
        if (error && (error.status === 401 || error.status === 403)) {
          const authMsg = 'Your admin session has expired — sign in again.';
          showCatalogFormError(authMsg);
          handleAuthLost(authMsg);
          return;
        }
        const message = (error && error.errors && error.errors.message) || (error && error.message) || 'The product could not be saved. Please try again.';
        showCatalogFormError(message);
        toast(message, true);
      }
    })();
    return true;
  }

  async function deleteCatalogProduct(productId) {
    if (!session || state.catalogBusy) return;
    const product = findCatalogProduct(productId);
    if (!product) return;

    let confirmed = false;
    try {
      confirmed = window.confirm(`Permanently delete "${product.name}" from the catalog?\n\nThis removes the product from the live storefront immediately.\nA copy stays in Backup Storage so you can restore it later.\n\nThis action cannot be undone from this panel.`);
    } catch { confirmed = false; }
    if (!confirmed) return;

    const previousList = catalogSourceList();
    const previousIndex = previousList.findIndex((p) => p && p.id === productId);
    /* Optimistic UI: remove the row immediately, sync in background. */
    state.catalogAll = previousList.filter((p) => p && p.id !== productId);
    state.catalogFullTotal = Math.max(
      state.catalogAll.length,
      Math.max(0, (Number(state.catalogFullTotal) || 0) - 1),
    );
    if (state.catalogEditing === productId) state.catalogEditing = null;
    applyCatalogLocalView();
    writeCatalogCache(state.catalogAll, state.catalogFullTotal);
    renderCatalog();

    try {
      const res = await apiRequest(`/api/admin/catalog/${encodeURIComponent(productId)}`, {
        method: 'DELETE',
        body: { confirm: true },
        timeout: CATALOG_TIMEOUT_MS,
      });
      toast((res && res.message) || `"${product.name}" permanently deleted. A copy stays in Backup Storage.`);
      refreshCatalogBackupInfo();
    } catch (error) {
      const current = catalogSourceList().slice();
      const insertAt = previousIndex >= 0 ? Math.min(previousIndex, current.length) : 0;
      if (!current.some((p) => p && p.id === productId)) current.splice(insertAt, 0, product);
      state.catalogAll = current;
      state.catalogFullTotal = Math.max(current.length, (Number(state.catalogFullTotal) || 0) + 1);
      applyCatalogLocalView();
      writeCatalogCache(state.catalogAll, state.catalogFullTotal);
      renderCatalog();
      if (error && (error.status === 401 || error.status === 403)) {
        handleAuthLost('Your admin session has expired — sign in again.');
        return;
      }
      toast((error && error.message) || 'The product could not be deleted. Please try again.', true);
    }
  }

  /* ---- Catalog rendering ------------------------------------------------ */
  function catalogProductImageHtml(product) {
    const img = safeImage(product.image_url);
    if (img) return `<span class="adm-cat-thumb"><img src="${esc(img)}" alt="" loading="lazy" decoding="async" /></span>`;
    return '<span class="adm-cat-thumb is-empty" aria-hidden="true"></span>';
  }

  function catalogStatusBadge(product) {
    const active = Boolean(product.is_active);
    const ni = Boolean(product.new_in);
    return [
      `<span class="adm-cat-badge${active ? ' is-active' : ' is-inactive'}">${active ? 'Live' : 'Hidden'}</span>`,
      ni ? '<span class="adm-cat-badge is-new">New In</span>' : '',
    ].join('');
  }

  function catalogSeasonChip(season) {
    return `<span class="adm-cat-season">${esc(season || 'All-Season')}</span>`;
  }

  function catalogPriceHtml(product) {
    const now = esc(money(product.price));
    const cmp = product.compare_at_price != null ? `<s class="adm-cat-price-was">${esc(money(product.compare_at_price))}</s>` : '';
    return `<span class="adm-cat-price"><span class="adm-cat-price-now">AED ${now}</span>${cmp}</span>`;
  }

  function catalogProductRowHtml(product) {
    const busy = Boolean(state.catalogBusy && state.catalogBusy.id === product.id);
    const editing = state.catalogEditing === product.id;
    if (editing) return catalogEditRowHtml(product);

    const img = catalogProductImageHtml(product);
    const status = catalogStatusBadge(product);
    const season = catalogSeasonChip(product.season);
    const price = catalogPriceHtml(product);
    const sku = esc(product.sku || '—');
    const name = esc(product.name || 'FAEE Piece');
    const desc = esc(product.description || '').slice(0, 90);
    const cat = esc(product.category_label || 'Accessories');
    const stock = toNumber(product.stock);
    const sub = esc(canonicalSubcategoryLabel(product.subcategory) || '—');

    return `<tr data-cat-row="${esc(product.id)}">
      <td class="adm-cat-td-img">${img}</td>
      <td>
        <div class="adm-cat-name-wrap">
          <span class="adm-cat-name">${name}</span>
          <span class="adm-cat-sku">SKU ${sku}</span>
        </div>
        <span class="adm-cat-sub">${desc}</span>
      </td>
      <td><span class="adm-cat-cat">${cat}${sub ? ` · ${sub}` : ''}</span></td>
      <td>${season}</td>
      <td>${price}</td>
      <td><span class="adm-cat-stock">${count(stock)} ${stock === 1 ? 'piece' : 'pieces'}</span></td>
      <td>${status}</td>
      <td class="adm-cat-td-actions">
        <button class="adm-row-btn is-icon" type="button" data-cat-edit="${esc(product.id)}" title="Edit ${esc(name)}" aria-label="Edit ${esc(name)}"${busy ? ' disabled' : ''}>${ICONS.tag}</button>
        <button class="adm-row-btn is-danger" type="button" data-cat-delete="${esc(product.id)}" title="Delete ${esc(name)}" aria-label="Delete ${esc(name)}"${busy ? ' disabled' : ''}>${ICONS.trash}</button>
      </td>
    </tr>`;
  }

  function catalogEditRowHtml(product) {
    const busy = Boolean(state.catalogBusy && state.catalogBusy.id === product.id);
    const img = catalogProductImageHtml(product);
    const currentSeason = product.season || 'All-Season';
    const currentCat = product.category || 'accessories';
    const isNewIn = Boolean(product.new_in);
    const isActive = Boolean(product.is_active);

    return `<tr data-cat-row="${esc(product.id)}" class="adm-cat-editing">
      <td class="adm-cat-td-img">${img}</td>
      <td colspan="6">
        <form class="adm-cat-edit-form" id="admCatEditForm-${esc(product.id)}" novalidate>
          <div class="adm-cat-edit-grid">
            <div class="adm-cat-edit-field">
              <label class="adm-cat-edit-label">Title</label>
              <input class="adm-input" type="text" name="name" value="${esc(product.name || '')}" required />
            </div>
            <div class="adm-cat-edit-field">
              <label class="adm-cat-edit-label">Category</label>
              <select class="adm-select" name="category">${catalogCategoryOptions(currentCat)}</select>
            </div>
            <div class="adm-cat-edit-field">
              <label class="adm-cat-edit-label">Season</label>
              <select class="adm-select" name="season">${catalogSeasonOptions(currentSeason)}</select>
            </div>
            <div class="adm-cat-edit-field">
              <label class="adm-cat-edit-label">Price (AED)</label>
              <input class="adm-input" type="number" step="0.01" min="0" name="price" value="${toNumber(product.price)}" required />
            </div>
            <div class="adm-cat-edit-field">
              <label class="adm-cat-edit-label">Compare Price (AED)</label>
              <input class="adm-input" type="number" step="0.01" min="0" name="compare_at_price" value="${product.compare_at_price != null ? toNumber(product.compare_at_price) : ''}" />
            </div>
            <div class="adm-cat-edit-field">
              <label class="adm-cat-edit-label">Stock</label>
              <input class="adm-input" type="number" min="0" name="stock" value="${toNumber(product.stock)}" />
            </div>
            <div class="adm-cat-edit-field adm-cat-edit-full">
              <label class="adm-cat-edit-label">Description</label>
              <textarea class="adm-input" name="description" rows="2">${esc(product.description || '')}</textarea>
            </div>
            <div class="adm-cat-edit-field adm-cat-edit-full">
              <label class="adm-cat-edit-label">Sizes (comma-separated)</label>
              <input class="adm-input" type="text" name="sizes" placeholder="e.g. M, L, XL, XXL" value="${esc(Array.isArray(product.sizes) ? product.sizes.join(', ') : '')}" />
            </div>
            <div class="adm-cat-edit-field adm-cat-edit-bool">
              <label class="adm-cat-edit-check"><input type="checkbox" name="new_in"${isNewIn ? ' checked' : ''} /> New In</label>
              <label class="adm-cat-edit-check"><input type="checkbox" name="is_active"${isActive ? ' checked' : ''} /> Visible on storefront</label>
            </div>
            <div class="adm-cat-edit-field adm-cat-edit-actions">
              <button class="adm-btn adm-btn-primary" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Saving…' : ICONS.save + ' Save'}</button>
              <button class="adm-btn adm-btn-ghost" type="button" data-cat-cancel="${esc(product.id)}">Cancel</button>
            </div>
          </div>
        </form>
      </td>
      <td class="adm-cat-td-actions">
        <button class="adm-row-btn is-icon" type="button" data-cat-cancel="${esc(product.id)}" title="Cancel edit" aria-label="Cancel edit">${ICONS.trash}</button>
      </td>
    </tr>`;
  }

  function renderCatalogChips() {
    if (!dom.catalogCategoryChips) return;
    const activeCategory = normalizeCatalogFilterCategory((state.catalogFilter || {}).category);
    const counts = catalogCategoryCounts();
    const html = CATALOG_CHIP_CATEGORIES.map((chip) => {
      const active = chip.key === activeCategory;
      return `<button class="adm-chip adm-cat-chip${active ? ' is-active' : ''}" type="button" data-cat-chip="${esc(chip.key)}" aria-pressed="${active}">${esc(chip.label)} <span class="adm-chip-count adm-cat-chip-count">${esc(count(counts[chip.key] || 0))}</span></button>`;
    }).join('');
    if (html === catalogChipsHtmlSig) return;
    catalogChipsHtmlSig = html;
    dom.catalogCategoryChips.innerHTML = html;
  }

  function renderCatalogTable() {
    if (!dom.catalogProductsTbody) return;
    /* The server returns the active page already filtered/sorted. */
    const visible = (state.catalog || []).filter(Boolean);
    let html;
    let empty = false;
    if (!visible.length) {
      const offline = !catalogSourceList().length && Boolean(state.catalogError);
      html = offline
        ? '<tr><td colspan="8" class="adm-cat-empty">Backend offline / unreachable — use Retry once the FAEE backend is running.</td></tr>'
        : '<tr><td colspan="8" class="adm-cat-empty">No products match this filter. Add a product or clear the filters.</td></tr>';
      empty = true;
    } else {
      html = visible.map(catalogProductRowHtml).join('');
    }
    if (dom.catalogProductsEmpty) dom.catalogProductsEmpty.hidden = !empty;
    if (html === catalogTableHtmlSig) return;
    catalogTableHtmlSig = html;
    setTbodyRows(dom.catalogProductsTbody, html);
  }

  function renderCatalogCapacity() {
    if (!dom.catalogCapacityBanner) return;
    const cap = state.catalogCapacity && typeof state.catalogCapacity === 'object' ? state.catalogCapacity : null;
    if (!cap || !Number.isFinite(Number(cap.max)) || Number(cap.max) <= 0) {
      dom.catalogCapacityBanner.hidden = true;
      return;
    }
    const status = String(cap.status || 'ok');
    const show = status === 'warning' || status === 'critical' || status === 'full';
    dom.catalogCapacityBanner.hidden = !show;
    if (!show) return;
    dom.catalogCapacityBanner.classList.remove('is-warning', 'is-critical', 'is-full');
    dom.catalogCapacityBanner.classList.add(`is-${status}`);
    const used = Math.max(0, Number(cap.used) || 0);
    const max = Math.max(1, Number(cap.max) || 1);
    const remaining = Math.max(0, Number(cap.remaining) || 0);
    if (dom.catalogCapacityTitle) {
      dom.catalogCapacityTitle.textContent = status === 'warning'
        ? 'Catalog storage headroom'
        : status === 'full' ? 'Catalog capacity reached' : 'Catalog almost full';
    }
    if (dom.catalogCapacityText) {
      dom.catalogCapacityText.textContent = cap.message
        || `${count(used)} of ${count(max)} products used — ${count(remaining)} slots remaining.`;
    }
    if (dom.catalogCapacityMeter) {
      dom.catalogCapacityMeter.style.width = `${Math.min(100, Math.round((used / max) * 100))}%`;
    }
  }

  function renderCatalogPagination() {
    if (!dom.catalogPagination) return;
    const total = Math.max(0, Number(state.catalogTotal) || 0);
    const pageSize = Math.max(1, Number(state.catalogPageSize) || CATALOG_PAGE_SIZE_DEFAULT);
    const pages = Math.max(1, Number(state.catalogPages) || Math.ceil(total / pageSize) || 1);
    const page = Math.min(Math.max(1, Number(state.catalogPage) || 1), pages);
    dom.catalogPagination.hidden = total <= pageSize;
    if (dom.catalogPageInfo) {
      dom.catalogPageInfo.textContent = total
        ? `Page ${page} of ${pages} · ${count(total)} product${total === 1 ? '' : 's'}`
        : 'No products';
    }
    const busy = Boolean(state.catalogBusy);
    if (dom.catalogPrevPage) dom.catalogPrevPage.disabled = busy || page <= 1;
    if (dom.catalogNextPage) dom.catalogNextPage.disabled = busy || page >= pages;
    if (dom.catalogPageSize && String(dom.catalogPageSize.value) !== String(pageSize)) {
      dom.catalogPageSize.value = String(CATALOG_PAGE_SIZES.includes(pageSize) ? pageSize : CATALOG_PAGE_SIZE_DEFAULT);
    }
  }

  function customCatalogCategories() {
    return (state.catalogCategories || []).filter((cat) => cat && cat.key && cat.title);
  }

  function renderCatalogAddedCategories() {
    if (!dom.catalogAddedCategoriesStrip || !dom.catalogAddedCategoriesList) return;
    const cats = customCatalogCategories();
    dom.catalogAddedCategoriesStrip.hidden = cats.length === 0;
    if (!cats.length) {
      dom.catalogAddedCategoriesList.innerHTML = '';
      return;
    }
    dom.catalogAddedCategoriesList.innerHTML = cats.map((cat) => {
      const removing = state.catalogCategoryRemoving === cat.key;
      return `<span class="adm-cat-added-item" role="listitem" data-category-key="${esc(cat.key)}">
        <span class="adm-cat-added-name">${esc(cat.title || cat.key)}</span>
        <button class="adm-cat-added-remove" type="button" data-category-remove="${esc(cat.key)}" aria-label="Remove ${esc(cat.title || cat.key)} category"${removing ? ' disabled' : ''}>${removing ? 'Removing…' : 'Remove'}</button>
      </span>`;
    }).join('');
  }

  function renderCatalogProductsPanel() {
    if (!dom.catalogProductsPanel) return;
    dom.catalogProductsPanel.hidden = false;
    renderCatalogFilters();
    renderCatalogCapacity();
    renderCatalogAddedCategories();
    renderCatalogTable();
    renderCatalogPagination();
    if (dom.catalogAddBtn) dom.catalogAddBtn.disabled = false;
  }

  function renderCatalogFilters() {
    const f = state.catalogFilter || {};
    if (dom.catalogCategoryFilter) {
      const categoryOptions = catalogFilterCategoryOptions(f.category);
      if (dom.catalogCategoryFilter.innerHTML !== categoryOptions) {
        dom.catalogCategoryFilter.innerHTML = categoryOptions;
      }
      const categoryValue = normalizeCatalogFilterCategory(f.category);
      if (dom.catalogCategoryFilter.value !== categoryValue) dom.catalogCategoryFilter.value = categoryValue;
    }
    if (dom.catalogSeasonFilter) {
      const seasonOptions = catalogFilterSeasonOptions(f.season);
      if (dom.catalogSeasonFilter.innerHTML !== seasonOptions) {
        dom.catalogSeasonFilter.innerHTML = seasonOptions;
      }
      const seasonValue = f.season === 'all' || CATALOG_FILTER_SEASONS.includes(f.season) ? f.season : 'all';
      if (dom.catalogSeasonFilter.value !== seasonValue) dom.catalogSeasonFilter.value = seasonValue;
    }
    if (dom.catalogSearch && dom.catalogSearch.value !== (f.search || '')) dom.catalogSearch.value = f.search || '';
    renderCatalogChips();
  }

  /* ---- Backup Storage drawer rendering ------------------------------- */
  function backupFilteredProducts(products) {
    const q = String(state.catalogBackupSearch || '').trim().toLowerCase();
    const list = Array.isArray(products) ? products.filter(Boolean) : [];
    if (!q) return list;
    return list.filter((item) => {
      const hay = [item.name, item.sku, item.category_label, item.category]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function renderCatalogBackupList() {
    if (!dom.catalogSnapshotsList) return;
    const status = state.catalogBackupStatus && typeof state.catalogBackupStatus === 'object' ? state.catalogBackupStatus : null;
    const products = status && Array.isArray(status.saved_products) ? status.saved_products.filter(Boolean) : [];
    const busy = Boolean(state.catalogBusy && (state.catalogBusy.restoring || state.catalogBusy.removing));
    const activeId = state.catalogBusy && state.catalogBusy.id ? String(state.catalogBusy.id) : '';
    const restoringAll = Boolean(state.catalogBusy && state.catalogBusy.restoring && !activeId);
    const loading = !status && (state.catalogBackupLoading || !state.catalogBackupError);

    if (loading) {
      dom.catalogSnapshotsList.innerHTML = '<tr><td colspan="5" class="adm-cat-empty">Loading saved products…</td></tr>';
      if (dom.catalogSnapshotsEmpty) dom.catalogSnapshotsEmpty.hidden = true;
      if (dom.catalogBackupPagination) dom.catalogBackupPagination.hidden = true;
      if (dom.catalogBackupPageInfo) dom.catalogBackupPageInfo.textContent = '';
      return;
    }
    const filtered = backupFilteredProducts(products);
    if (!products.length) {
      dom.catalogSnapshotsList.innerHTML = '';
      if (dom.catalogSnapshotsEmpty) dom.catalogSnapshotsEmpty.hidden = false;
      if (dom.catalogBackupPagination) dom.catalogBackupPagination.hidden = true;
      if (dom.catalogBackupPageInfo) dom.catalogBackupPageInfo.textContent = '';
      return;
    }
    if (dom.catalogSnapshotsEmpty) dom.catalogSnapshotsEmpty.hidden = true;

    const pageSize = CATALOG_BACKUP_PAGE_SIZE;
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (state.catalogBackupPage > pages) state.catalogBackupPage = pages;
    if (state.catalogBackupPage < 1) state.catalogBackupPage = 1;
    const page = state.catalogBackupPage;
    const start = (page - 1) * pageSize;
    const visible = filtered.slice(start, start + pageSize);

    if (dom.catalogBackupPageInfo) {
      dom.catalogBackupPageInfo.textContent = filtered.length
        ? `Page ${page} of ${pages} · ${count(filtered.length)} saved`
        : 'No saved products match this search';
    }
    if (dom.catalogBackupPagination) dom.catalogBackupPagination.hidden = filtered.length <= pageSize;
    if (dom.catalogBackupPrev) dom.catalogBackupPrev.disabled = busy || page <= 1;
    if (dom.catalogBackupNext) dom.catalogBackupNext.disabled = busy || page >= pages;

    if (!visible.length) {
      dom.catalogSnapshotsList.innerHTML = '<tr><td colspan="5" class="adm-cat-empty">No saved products match this search.</td></tr>';
      return;
    }

    dom.catalogSnapshotsList.innerHTML = visible.map((item) => {
      const id = item && item.id ? String(item.id) : '';
      const isRestoring = Boolean(activeId && activeId === id && state.catalogBusy.restoring);
      const isRemoving = Boolean(activeId && activeId === id && state.catalogBusy.removing);
      const disabled = busy || restoringAll || !id;
      const collection = item.category_label || catalogCategoryLabel(item.category);
      return `<tr data-cat-bk-row="${esc(id)}">
        <td><span class="adm-cat-snap-label">${esc(item.name || 'Untitled product')}</span></td>
        <td><span class="adm-cat-snap-type">${esc(collection)}</span></td>
        <td class="adm-th-right"><span class="adm-cat-snap-count">${esc(moneyFine(item.price))}</span></td>
        <td><span class="adm-cat-snap-date">${esc(formatDateTime(item.saved_at))}</span></td>
        <td class="adm-cat-td-actions adm-bk-actions-cell">
          <button class="adm-row-btn is-restore" type="button" data-cat-bk-restore="${esc(id)}"${disabled ? ' disabled' : ''}>${isRestoring ? 'Restoring…' : 'Restore to Store'}</button>
          <button class="adm-row-btn is-danger" type="button" data-cat-bk-remove="${esc(id)}"${disabled ? ' disabled' : ''}>${isRemoving ? 'Removing…' : 'Remove from Backup'}</button>
        </td>
      </tr>`;
    }).join('');
  }

  function renderCatalogBackupDrawer() {
    const status = state.catalogBackupStatus && typeof state.catalogBackupStatus === 'object' ? state.catalogBackupStatus : null;
    const busy = state.catalogBusy && typeof state.catalogBusy === 'object' ? state.catalogBusy : null;
    const restoring = Boolean(busy && busy.restoring);
    const removing = Boolean(busy && busy.removing);
    const products = status && Array.isArray(status.saved_products) ? status.saved_products.filter(Boolean) : [];

    if (dom.catalogBackupStatus) {
      const el = dom.catalogBackupStatus;
      el.classList.remove('is-ok', 'is-warn', 'is-bad');
      if (!status && (state.catalogBackupLoading || !state.catalogBackupError)) {
        el.classList.add('is-warn');
        el.innerHTML = '<span class="adm-bk-status-dot"></span>Loading saved products…';
      } else if (status) {
        if (products.length) {
          el.classList.add('is-ok');
          el.innerHTML = `<span class="adm-bk-status-dot"></span>${esc(count(products.length))} saved product${products.length === 1 ? '' : 's'} ready for quick recovery.`;
        } else {
          el.classList.add('is-warn');
          el.innerHTML = '<span class="adm-bk-status-dot"></span>No products saved yet — add or edit a product to save a copy here.';
        }
      } else {
        el.classList.add('is-warn');
        const message = state.catalogBackupError || 'Saved products could not be loaded right now. Please try again.';
        el.innerHTML = `<span class="adm-bk-status-dot"></span>${esc(message)}`;
      }
    }

    if (dom.catalogBackupProducts) {
      dom.catalogBackupProducts.textContent = status ? `${count(products.length)} saved` : '—';
    }

    if (dom.catalogRestoreLatestBtn) {
      dom.catalogRestoreLatestBtn.disabled = Boolean(restoring || removing || !products.length);
      const label = dom.catalogRestoreLatestBtn.querySelector('.adm-btn-label');
      if (label) label.textContent = restoring ? 'Restoring…' : 'Restore All Products';
    }

    renderCatalogBackupList();
  }

  /* Pure DOM render: never start a catalog/admin sync from here or from any
     DOM mutation callback. */
  function renderCatalog() {
    if (!dom.catalogProductsPanel) return;
    renderNavCounts();
    renderCatalogProductsPanel();
    if (state.catalogBackupOpen || state.catalogBackupStatus) renderCatalogBackupDrawer();
  }

  /* ---- Backup Storage drawer (open / close) -------------------------- */
  function openCatalogBackupDrawer() {
    if (!dom.catalogBackupDrawer) return;
    state.catalogBackupOpen = true;
    if (dom.catalogBackupSearch) dom.catalogBackupSearch.value = state.catalogBackupSearch || '';
    dom.catalogBackupDrawer.hidden = false;
    void dom.catalogBackupDrawer.offsetWidth;
    dom.catalogBackupDrawer.classList.add('is-open');
    dom.catalogBackupDrawer.setAttribute('aria-hidden', 'false');
    syncBodyScroll();
    renderCatalogBackupDrawer();
    if (session) fetchCatalogBackupStatus();
  }

  function closeCatalogBackupDrawer() {
    if (!dom.catalogBackupDrawer) return;
    state.catalogBackupOpen = false;
    dom.catalogBackupDrawer.classList.remove('is-open');
    dom.catalogBackupDrawer.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (!state.catalogBackupOpen && dom.catalogBackupDrawer) dom.catalogBackupDrawer.hidden = true;
    }, 280);
    syncBodyScroll();
  }

  /* ---- Catalog product drawer (add / edit) ---------------------------- */
  function openCatalogProductDrawer(mode = 'add', product = null) {
    if (!dom.catalogProductDrawer) return;
    state.catalogEditing = mode === 'add' ? 'new' : (product ? product.id : null);
    const isAdd = mode === 'add';
    const p = product || {};

    /* Always start with a clean image picker (no stale file/preview/errors). */
    resetCatalogImagePicker();
    clearCatalogFormError();

    if (dom.catalogDrawerTitle) dom.catalogDrawerTitle.textContent = isAdd ? 'Add New Product' : `Edit Product — ${p.name || ''}`;
    if (dom.catalogDrawerMode) dom.catalogDrawerMode.textContent = isAdd ? 'CREATE' : 'EDIT';
    if (dom.catalogProductId) dom.catalogProductId.value = p.id || '';
    if (dom.catalogProductForm) dom.catalogProductForm.reset();

    if (dom.catalogProductName) dom.catalogProductName.value = p.name || '';
    if (dom.catalogProductCategory) dom.catalogProductCategory.innerHTML = catalogCategoryOptions(p.category || 'accessories');
    syncCatalogProductSubcategory(p.subcategory || '');
    if (dom.catalogProductSeason) dom.catalogProductSeason.innerHTML = catalogSeasonOptions(p.season || 'All-Season');
    if (dom.catalogProductPrice) dom.catalogProductPrice.value = toNumber(p.price) || '';
    if (dom.catalogProductComparePrice) dom.catalogProductComparePrice.value = p.compare_at_price != null ? toNumber(p.compare_at_price) : '';
    if (dom.catalogProductStock) dom.catalogProductStock.value = toNumber(p.stock) || '';
    if (dom.catalogProductSizes) dom.catalogProductSizes.value = Array.isArray(p.sizes) ? p.sizes.join(', ') : '';
    if (dom.catalogProductDescription) dom.catalogProductDescription.value = p.description || '';
    if (dom.catalogProductNewIn) dom.catalogProductNewIn.checked = Boolean(p.new_in);
    if (dom.catalogProductIsActive) dom.catalogProductIsActive.checked = Boolean(p.is_active !== false);
    if (dom.catalogProductSku) dom.catalogProductSku.value = p.sku || '';

    /* Image value + preview */
    const imageValue = p.image_url || '';
    state.catalogExistingImageUrl = imageValue;
    if (dom.catalogImageUrl) dom.catalogImageUrl.value = imageValue;
    if (dom.catalogImageUrlField) dom.catalogImageUrlField.value = imageValue;
    if (dom.catalogImagePreviewWrap) dom.catalogImagePreviewWrap.hidden = true;
    if (dom.catalogImagePreview) dom.catalogImagePreview.src = '';
    if (dom.catalogImagePreviewMeta) dom.catalogImagePreviewMeta.textContent = imageValue ? 'Current image' : '';
    if (p.image_url) {
      const img = safeImage(p.image_url);
      if (img && dom.catalogImagePreview && dom.catalogImagePreviewWrap) {
        dom.catalogImagePreview.src = img;
        dom.catalogImagePreviewWrap.hidden = false;
      }
    }

    dom.catalogProductDrawer.hidden = false;
    void dom.catalogProductDrawer.offsetWidth;
    dom.catalogProductDrawer.classList.add('is-open');
    dom.catalogProductDrawer.setAttribute('aria-hidden', 'false');
    syncBodyScroll();
    try { if (dom.catalogProductName) dom.catalogProductName.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  function closeCatalogProductDrawer() {
    if (!dom.catalogProductDrawer) return;
    state.catalogEditing = null;
    renderCatalogTable();
    resetCatalogImagePicker();
    dom.catalogProductDrawer.classList.remove('is-open');
    dom.catalogProductDrawer.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (!state.catalogEditing) dom.catalogProductDrawer.hidden = true;
    }, 280);
    syncBodyScroll();
  }

  function openCatalogCategoryDrawer() {
    if (!dom.catalogCategoryDrawer) return;
    dom.catalogCategoryDrawer.hidden = false;
    void dom.catalogCategoryDrawer.offsetWidth;
    dom.catalogCategoryDrawer.classList.add('is-open');
    dom.catalogCategoryDrawer.setAttribute('aria-hidden', 'false');
    syncBodyScroll();
    try { if (dom.catalogCategoryName) dom.catalogCategoryName.focus({ preventScroll: true }); } catch { /* ignore */ }
  }

  function closeCatalogCategoryDrawer() {
    if (!dom.catalogCategoryDrawer) return;
    dom.catalogCategoryDrawer.classList.remove('is-open');
    dom.catalogCategoryDrawer.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (!dom.catalogCategoryDrawer.classList.contains('is-open')) dom.catalogCategoryDrawer.hidden = true;
    }, 280);
    syncBodyScroll();
  }

  function collectCatalogFormData(form) {
    if (!form) return null;
    const fd = new FormData(form);
    const data = {
      name: String(fd.get('name') || '').trim(),
      category: String(fd.get('category') || '').trim().toLowerCase(),
      season: String(fd.get('season') || 'All-Season').trim(),
      price: String(fd.get('price') || '').trim(),
      compare_at_price: String(fd.get('compare_at_price') || '').trim() || null,
      stock: String(fd.get('stock') || '').trim(),
      sizes: String(fd.get('sizes') || '').trim(),
      description: String(fd.get('description') || '').trim(),
      new_in: fd.get('new_in') === 'on' || fd.get('new_in') === 'true',
      is_active: fd.get('is_active') === 'on' || fd.get('is_active') === 'true',
      sku: String(fd.get('sku') || '').trim() || undefined,
      image_url: String(fd.get('image_url') || (dom.catalogImageUrlField && dom.catalogImageUrlField.value) || '').trim() || undefined,
    };
    if (form.querySelector('[name="subcategory"]')) {
      data.subcategory = canonicalSubcategoryLabel(String(fd.get('subcategory') || '').trim());
    }

    /* Basic client-side validation before sending */
    if (!data.name || data.name.length < 2) {
      toast('Product title must be at least 2 characters.', true);
      if (dom.catalogProductName) dom.catalogProductName.focus();
      return null;
    }
    const catKeys = CATALOG_CATEGORIES.map((c) => c.key);
    if (!catKeys.includes(data.category)) {
      toast('Please select a valid category.', true);
      return null;
    }
    if (data.subcategory) {
      const allowedSubs = (CATALOG_SUBCATEGORIES[data.category] || []).map(canonicalSubcategoryLabel);
      catalogSourceList().forEach((p) => {
        if (!p || p.category !== data.category || !p.subcategory) return;
        const name = canonicalSubcategoryLabel(p.subcategory);
        if (name && !allowedSubs.includes(name)) allowedSubs.push(name);
      });
      if (!allowedSubs.includes(data.subcategory)) {
        toast('Please select a valid sub-category.', true);
        if (dom.catalogProductSubcategory) dom.catalogProductSubcategory.focus();
        return null;
      }
    }
    const priceN = Number(data.price);
    if (!Number.isFinite(priceN) || priceN < 0) {
      toast('Price must be a non-negative number.', true);
      if (dom.catalogProductPrice) dom.catalogProductPrice.focus();
      return null;
    }
    if (data.compare_at_price != null && data.compare_at_price !== '') {
      const cpN = Number(data.compare_at_price);
      if (!Number.isFinite(cpN) || cpN < 0) {
        toast('Compare price must be a non-negative number.', true);
        if (dom.catalogProductComparePrice) dom.catalogProductComparePrice.focus();
        return null;
      }
    }
    data.sizes = data.sizes ? data.sizes.split(',').map((s) => s.trim()).filter(Boolean) : [];
    return data;
  }

  async function handleCatalogFormSubmit(event) {
    event.preventDefault();
    if (state.catalogBusy) return;
    const form = event.target;
    if (!form) return;
    clearCatalogFormError();

    const data = collectCatalogFormData(form);
    if (!data) return;

    const editingId = dom.catalogProductId ? String(dom.catalogProductId.value || '').trim() : '';
    if (editingId) data.id = editingId;

    /* Edge case: a file is sitting in the input but its change handler never
       ran (e.g. programmatic selection). Adopt it into the pending state. */
    const imageFileInput = dom.catalogImageInput;
    if (!state.catalogPendingImage && imageFileInput && imageFileInput.files && imageFileInput.files.length > 0) {
      await processCatalogImageFile(imageFileInput.files[0]);
    }

    /* If optimization is still running, wait for it so the upload always uses
       the latest selection — the preview is already visible from selection. */
    if (state.catalogImageOptimizing && state.catalogImageTask) {
      showCatalogImageStatus('Finishing image preparation before saving…', 'busy');
      try { await state.catalogImageTask; } catch { /* handled inside */ }
    }

    const pending = state.catalogPendingImage;
    if (pending && !pending.uploadFile) {
      const message = 'The selected image could not be prepared. Please choose a JPEG, PNG or WEBP photo.';
      showCatalogImageError(message);
      toast(message, true);
      if (dom.catalogImageUploadZone) dom.catalogImageUploadZone.focus();
      return;
    }

    if (pending && pending.uploadFile) {
      showCatalogImageStatus(`Uploading ${pending.uploadName || 'image'} with the product…`, 'busy');
    }

    /* The image file travels in the same multipart request as the product
       (POST /api/admin/catalog or PUT /api/admin/catalog/:id), so the backend
       stores it in uploads/, mirrors it to Backup Storage and returns the
       saved product with its final image_url. */
    const saved = await saveCatalogProduct(data, pending && pending.uploadFile ? pending : null);
    if (saved) {
      clearCatalogPendingSelection({ hidePreview: true });
      closeCatalogProductDrawer();
    } else if (pending && pending.uploadFile) {
      showCatalogImageStatus(
        `Selected ${pending.uploadName || 'image'} is still ready — fix the error above and save again.`,
        'warning',
      );
    }
  }

  /* ---- Add New Category block ----------------------------------------- */
  function clearCatalogCategoryFormError() {
    if (!dom.catalogCategoryFormError) return;
    dom.catalogCategoryFormError.hidden = true;
    dom.catalogCategoryFormError.textContent = '';
  }

  function showCatalogCategoryFormError(text) {
    if (!dom.catalogCategoryFormError) return;
    dom.catalogCategoryFormError.textContent = String(text || '');
    dom.catalogCategoryFormError.hidden = false;
  }

  function clearCatalogCategoryImageFeedback() {
    if (dom.catalogCategoryImageStatus) {
      dom.catalogCategoryImageStatus.hidden = true;
      dom.catalogCategoryImageStatus.textContent = '';
      dom.catalogCategoryImageStatus.classList.remove('is-success', 'is-warning', 'is-busy');
    }
    if (dom.catalogCategoryImageError) {
      dom.catalogCategoryImageError.hidden = true;
      dom.catalogCategoryImageError.textContent = '';
    }
  }

  function showCatalogCategoryImageStatus(text, tone = 'info') {
    if (dom.catalogCategoryImageError) {
      dom.catalogCategoryImageError.hidden = true;
      dom.catalogCategoryImageError.textContent = '';
    }
    if (!dom.catalogCategoryImageStatus) return;
    dom.catalogCategoryImageStatus.textContent = String(text || '');
    dom.catalogCategoryImageStatus.hidden = false;
    dom.catalogCategoryImageStatus.classList.remove('is-success', 'is-warning', 'is-busy');
    if (tone === 'success') dom.catalogCategoryImageStatus.classList.add('is-success');
    else if (tone === 'warning') dom.catalogCategoryImageStatus.classList.add('is-warning');
    else if (tone === 'busy') dom.catalogCategoryImageStatus.classList.add('is-busy');
  }

  function showCatalogCategoryImageError(text) {
    if (dom.catalogCategoryImageStatus) {
      dom.catalogCategoryImageStatus.hidden = true;
      dom.catalogCategoryImageStatus.textContent = '';
      dom.catalogCategoryImageStatus.classList.remove('is-success', 'is-warning', 'is-busy');
    }
    if (!dom.catalogCategoryImageError) return;
    dom.catalogCategoryImageError.textContent = String(text || '');
    dom.catalogCategoryImageError.hidden = false;
  }

  function clearCatalogCategoryPendingSelection() {
    const pending = state.catalogCategoryPendingImage;
    if (pending) revokeCatalogPreviewUrl(pending.previewUrl);
    state.catalogCategoryPendingImage = null;
    state.catalogCategoryImageOptimizing = false;
    state.catalogCategoryImageTask = null;
    state.catalogCategoryImageSelectionSeq += 1;
    if (dom.catalogCategoryImageInput) {
      dom.catalogCategoryImageInput.value = '';
      dom.catalogCategoryImageInput.disabled = false;
    }
    if (dom.catalogCategoryImageUploadZone) {
      dom.catalogCategoryImageUploadZone.classList.remove('is-busy', 'is-dragover');
      dom.catalogCategoryImageUploadZone.removeAttribute('aria-busy');
    }
    if (dom.catalogCategoryImageClearBtn) dom.catalogCategoryImageClearBtn.hidden = true;
    if (dom.catalogCategoryImagePreviewMeta) dom.catalogCategoryImagePreviewMeta.textContent = '';
    if (dom.catalogCategoryImagePreview) dom.catalogCategoryImagePreview.removeAttribute('src');
    if (dom.catalogCategoryImagePreviewWrap) dom.catalogCategoryImagePreviewWrap.hidden = true;
  }

  function resetCatalogCategoryImagePicker() {
    clearCatalogCategoryPendingSelection();
    clearCatalogCategoryImageFeedback();
  }

  async function processCatalogCategoryImageFile(file) {
    if (!file) {
      showCatalogCategoryImageError('No image file was selected. Please try again.');
      return;
    }
    clearCatalogCategoryFormError();
    if (!looksLikeImageFile(file)) {
      showCatalogCategoryImageError('That file is not an image. Please choose a JPEG, PNG or WEBP photo.');
      toast('That file is not an image. Please choose a JPEG, PNG or WEBP photo.', true);
      if (dom.catalogCategoryImageInput) dom.catalogCategoryImageInput.value = '';
      return;
    }

    const previous = state.catalogCategoryPendingImage;
    if (previous) revokeCatalogPreviewUrl(previous.previewUrl);
    const selectionId = state.catalogCategoryImageSelectionSeq + 1;
    state.catalogCategoryImageSelectionSeq = selectionId;

    const normalizedType = normalizeImageMime(file.type) || guessImageMimeFromName(file.name);
    const allowedOriginal = CATALOG_IMAGE_ALLOWED_TYPES.includes(normalizedType);
    const displayName = file.name || 'image';

    let previewUrl = '';
    try { previewUrl = URL.createObjectURL(file); } catch { previewUrl = ''; }
    const pending = {
      selectionId,
      originalFile: file,
      uploadFile: allowedOriginal
        ? asUploadableImageFile(file, normalizedType, uploadNameForMime(displayName, normalizedType))
        : null,
      uploadType: allowedOriginal ? normalizedType : '',
      uploadName: uploadNameForMime(displayName, allowedOriginal ? normalizedType : (normalizedType || 'image/jpeg')),
      previewUrl,
      optimized: false,
      width: 0,
      height: 0,
      originalSize: file.size || 0,
      optimizedSize: file.size || 0,
      decodeFailed: false,
    };
    state.catalogCategoryPendingImage = pending;
    state.catalogCategoryImageOptimizing = true;

    if (dom.catalogCategoryImagePreview && dom.catalogCategoryImagePreviewWrap) {
      if (previewUrl) {
        dom.catalogCategoryImagePreview.src = previewUrl;
        dom.catalogCategoryImagePreviewWrap.hidden = false;
      } else {
        readFileAsDataUrl(file).then((dataUrl) => {
          if (state.catalogCategoryPendingImage !== pending || !dataUrl) return;
          pending.previewUrl = dataUrl;
          dom.catalogCategoryImagePreview.src = dataUrl;
          dom.catalogCategoryImagePreviewWrap.hidden = false;
        }).catch(() => { /* inline status below still reports the selection */ });
      }
    }
    if (dom.catalogCategoryImagePreviewMeta) {
      dom.catalogCategoryImagePreviewMeta.textContent = `${displayName} · ${formatFileSize(file.size || 0)}`;
    }
    if (dom.catalogCategoryImageClearBtn) dom.catalogCategoryImageClearBtn.hidden = false;
    if (dom.catalogCategoryImageUploadZone) {
      dom.catalogCategoryImageUploadZone.classList.add('is-busy');
      dom.catalogCategoryImageUploadZone.setAttribute('aria-busy', 'true');
    }
    showCatalogCategoryImageStatus(`Selected ${displayName} (${formatFileSize(file.size || 0)}) — preparing preview…`, 'busy');

    const task = (async () => {
      try {
        const optimized = await optimizeCatalogImageFile(file);
        if (state.catalogCategoryPendingImage !== pending) return;
        const outType = normalizeImageMime(optimized.type) || normalizedType;
        pending.uploadType = outType;
        pending.uploadName = uploadNameForMime(optimized.name || displayName, outType);
        pending.uploadFile = asUploadableImageFile(optimized.blob || file, outType, pending.uploadName);
        pending.optimized = Boolean(optimized.optimized);
        pending.width = optimized.width || 0;
        pending.height = optimized.height || 0;
        pending.optimizedSize = Number(optimized.optimizedSize) || file.size || 0;
        pending.decodeFailed = Boolean(optimized.decodeFailed);

        if (dom.catalogCategoryImagePreviewMeta) {
          const dims = pending.width && pending.height ? ` · ${pending.width}×${pending.height}px` : '';
          dom.catalogCategoryImagePreviewMeta.textContent = `${pending.uploadName} · ${formatFileSize(pending.optimizedSize || pending.originalSize)}${dims}`;
        }
        if (pending.optimized) {
          showCatalogCategoryImageStatus(
            `Selected ${displayName} — optimized ${formatFileSize(pending.originalSize)} → ${formatFileSize(pending.optimizedSize)}, ready to save.`,
            'success',
          );
        } else if (pending.decodeFailed) {
          showCatalogCategoryImageStatus(
            `Selected ${displayName} — preview/optimization is unavailable for this file; the original will still be uploaded on save.`,
            'warning',
          );
        } else {
          showCatalogCategoryImageStatus(
            `Selected ${displayName} (${formatFileSize(pending.originalSize)}) — original quality kept, ready to save.`,
            'success',
          );
        }
      } catch (error) {
        if (state.catalogCategoryPendingImage !== pending) return;
        const reason = (error && error.message) || 'optimization failed';
        if (allowedOriginal) {
          pending.uploadType = normalizedType;
          pending.uploadName = uploadNameForMime(displayName, normalizedType);
          pending.uploadFile = asUploadableImageFile(file, normalizedType, pending.uploadName);
          pending.optimized = false;
          pending.optimizedSize = file.size || 0;
          showCatalogCategoryImageStatus(
            `Selected ${displayName} (${formatFileSize(file.size || 0)}) — optimization skipped (${reason}). The original file will be uploaded.`,
            'warning',
          );
        } else {
          pending.uploadFile = null;
          const message = `Could not prepare "${displayName}" (${reason}). Please choose a JPEG, PNG or WEBP photo.`;
          showCatalogCategoryImageError(message);
          toast(message, true);
        }
      } finally {
        if (state.catalogCategoryPendingImage === pending) {
          state.catalogCategoryImageOptimizing = false;
          if (dom.catalogCategoryImageUploadZone) {
            dom.catalogCategoryImageUploadZone.classList.remove('is-busy');
            dom.catalogCategoryImageUploadZone.removeAttribute('aria-busy');
          }
        }
      }
    })();
    state.catalogCategoryImageTask = task;
    await task;
  }

  async function handleCatalogCategoryImageUpload(event) {
    const input = (event && event.target) || dom.catalogCategoryImageInput;
    if (!input || !input.files || !input.files.length) {
      showCatalogCategoryImageError('No image file was selected. Please try again.');
      return;
    }
    const file = input.files[0];
    try { input.value = ''; } catch { /* ignore */ }
    await processCatalogCategoryImageFile(file);
  }

  function handleCatalogCategoryImageDrop(event) {
    event.preventDefault();
    if (dom.catalogCategoryImageUploadZone) dom.catalogCategoryImageUploadZone.classList.remove('is-dragover');
    const dt = event.dataTransfer;
    const file = dt && dt.files && dt.files.length ? dt.files[0] : null;
    if (file) processCatalogCategoryImageFile(file);
  }

  function collectCatalogCategoryFormData() {
    const name = dom.catalogCategoryName ? String(dom.catalogCategoryName.value || '').trim() : '';
    if (name.length < 2) {
      toast('Category name must be at least 2 characters.', true);
      if (dom.catalogCategoryName) dom.catalogCategoryName.focus();
      return null;
    }
    const headline = dom.catalogCategoryHeadline ? String(dom.catalogCategoryHeadline.value || '').trim() : '';
    if (!headline) {
      toast('Headline is required.', true);
      if (dom.catalogCategoryHeadline) dom.catalogCategoryHeadline.focus();
      return null;
    }
    const description = dom.catalogCategoryDescription ? String(dom.catalogCategoryDescription.value || '').trim() : '';
    if (!description) {
      toast('Description is required.', true);
      if (dom.catalogCategoryDescription) dom.catalogCategoryDescription.focus();
      return null;
    }
    const rawSubs = dom.catalogCategorySubcategories ? String(dom.catalogCategorySubcategories.value || '') : '';
    const seen = new Set();
    const subcategories = [];
    rawSubs.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean).forEach((nameValue) => {
      const lower = nameValue.toLowerCase();
      if (seen.has(lower)) return;
      seen.add(lower);
      subcategories.push(nameValue);
    });
    if (!subcategories.length) {
      toast('Add at least one sub-category.', true);
      if (dom.catalogCategorySubcategories) dom.catalogCategorySubcategories.focus();
      return null;
    }
    return { name, headline, description, subcategories };
  }

  function buildCatalogCategoryFormData(payload, pendingImage) {
    const fd = new FormData();
    fd.append('name', payload.name);
    fd.append('headline', payload.headline);
    fd.append('description', payload.description);
    fd.append('subcategories', JSON.stringify(payload.subcategories || []));
    if (pendingImage && pendingImage.uploadFile) {
      const file = pendingImage.uploadFile || pendingImage.originalFile;
      const filename = pendingImage.uploadName || 'category-hero.jpg';
      fd.append('image', file, filename);
    }
    return fd;
  }

  async function saveCatalogCategory(payload, pendingImage) {
    if (!session || state.catalogCategoryBusy) return false;
    state.catalogCategoryBusy = true;
    if (dom.catalogCategorySaveBtn) dom.catalogCategorySaveBtn.disabled = true;
    if (dom.catalogCategorySaveLabel) dom.catalogCategorySaveLabel.textContent = 'Saving…';
    clearCatalogCategoryFormError();
    try {
      const fd = buildCatalogCategoryFormData(payload, pendingImage);
      const res = await apiRequest('/api/admin/catalog/categories', {
        method: 'POST',
        body: fd,
        timeout: CATALOG_UPLOAD_TIMEOUT_MS,
      });
      if (res && res.data) {
        if (Array.isArray(res.categories)) {
          state.catalogCategories = res.categories;
        } else if (res.data.key) {
          state.catalogCategories = [...(state.catalogCategories || []).filter((c) => c && c.key !== res.data.key), res.data];
        }
        renderCatalogAddedCategories();
        toast((res && res.message) || `"${res.data.title || payload.name}" category saved.`);
        return true;
      }
      const emptyMsg = 'The category could not be saved. Please try again.';
      showCatalogCategoryFormError(emptyMsg);
      toast(emptyMsg, true);
      return false;
    } catch (error) {
      if (isAbortError(error)) return false;
      if (error && (error.status === 401 || error.status === 403)) {
        const authMsg = 'Your admin session has expired — sign in again.';
        showCatalogCategoryFormError(authMsg);
        handleAuthLost(authMsg);
        return false;
      }
      const message = (error && error.errors && error.errors.message) || (error && error.message) || 'The category could not be saved. Please try again.';
      showCatalogCategoryFormError(message);
      toast(message, true);
      return false;
    } finally {
      state.catalogCategoryBusy = false;
      if (dom.catalogCategorySaveBtn) dom.catalogCategorySaveBtn.disabled = false;
      if (dom.catalogCategorySaveLabel) dom.catalogCategorySaveLabel.textContent = 'Save Category';
    }
  }

  async function removeCatalogCategory(key) {
    const cleanKey = String(key || '').trim();
    if (!session || !cleanKey || state.catalogCategoryRemoving) return;
    const target = customCatalogCategories().find((cat) => cat.key === cleanKey);
    const label = target ? (target.title || target.key) : cleanKey;
    let confirmed = false;
    try {
      confirmed = window.confirm(
        `Remove "${label}" category?\n\n`
        + 'This deletes it from the category store and removes it from storefront collections and category filters. Products are not deleted.'
      );
    } catch { confirmed = false; }
    if (!confirmed) return;

    state.catalogCategoryRemoving = cleanKey;
    renderCatalogAddedCategories();
    try {
      const res = await apiRequest(`/api/admin/catalog/categories/${encodeURIComponent(cleanKey)}`, {
        method: 'DELETE',
        timeout: CATALOG_TIMEOUT_MS,
      });
      if (Array.isArray(res && res.categories)) {
        state.catalogCategories = res.categories;
      } else {
        state.catalogCategories = customCatalogCategories().filter((cat) => cat.key !== cleanKey);
      }
      toast((res && res.message) || `"${label}" category removed.`);
    } catch (error) {
      if (isAbortError(error)) return;
      if (error && (error.status === 401 || error.status === 403)) {
        handleAuthLost('Your admin session has expired — sign in again.');
        return;
      }
      toast((error && error.message) || 'The category could not be removed. Please try again.', true);
    } finally {
      state.catalogCategoryRemoving = '';
      renderCatalogAddedCategories();
    }
  }

  async function handleCatalogCategoryFormSubmit(event) {
    event.preventDefault();
    if (!session || state.catalogCategoryBusy) return;
    clearCatalogCategoryFormError();
    const data = collectCatalogCategoryFormData();
    if (!data) return;

    const imageFileInput = dom.catalogCategoryImageInput;
    if (!state.catalogCategoryPendingImage && imageFileInput && imageFileInput.files && imageFileInput.files.length > 0) {
      await processCatalogCategoryImageFile(imageFileInput.files[0]);
    }
    if (state.catalogCategoryImageOptimizing && state.catalogCategoryImageTask) {
      showCatalogCategoryImageStatus('Finishing image preparation before saving…', 'busy');
      try { await state.catalogCategoryImageTask; } catch { /* handled inside */ }
    }
    const pending = state.catalogCategoryPendingImage;
    if (!pending) {
      const message = 'Please choose a hero image for the category.';
      showCatalogCategoryImageError(message);
      toast(message, true);
      if (dom.catalogCategoryImageUploadZone) dom.catalogCategoryImageUploadZone.focus();
      return;
    }
    if (!pending.uploadFile) {
      const message = 'The selected hero image could not be prepared. Please choose a JPEG, PNG or WEBP photo.';
      showCatalogCategoryImageError(message);
      toast(message, true);
      if (dom.catalogCategoryImageUploadZone) dom.catalogCategoryImageUploadZone.focus();
      return;
    }

    showCatalogCategoryImageStatus(`Uploading ${pending.uploadName || 'image'} with the category…`, 'busy');
    const saved = await saveCatalogCategory(data, pending);
    if (saved) {
      if (dom.catalogCategoryForm) dom.catalogCategoryForm.reset();
      resetCatalogCategoryImagePicker();
      clearCatalogCategoryFormError();
      closeCatalogCategoryDrawer();
    } else if (pending && pending.uploadFile) {
      showCatalogCategoryImageStatus(
        `Selected ${pending.uploadName || 'image'} is still ready — fix the error above and save again.`,
        'warning',
      );
    }
  }

  /* ---- Client-side image handling (smart, quality-safe) ----------------
     · Files ≤ 4 MB and ≤ 2048 px longest side are uploaded byte-for-byte.
     · Only very large (> 4 MB) or oversized (> 2048 px) photos are resized
       to 2048 px max and re-encoded at 0.92 quality (JPEG stays JPEG,
       PNG/WEBP become alpha-safe WEBP).
     · The selected file + live preview are stored synchronously in state
       BEFORE optimization starts; if optimization throws or is skipped the
       original file is still kept and uploaded. Everything surfaces inline. */
  function formatFileSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
    if (n >= 1024) return `${Math.round(n / 1024)} KB`;
    return `${n} B`;
  }

  function normalizeImageMime(type) {
    const t = String(type || '').toLowerCase().trim();
    if (t === 'image/jpg' || t === 'image/pjpeg') return 'image/jpeg';
    if (t === 'image/x-png') return 'image/png';
    return t;
  }

  function imageExtensionForMime(mime) {
    if (mime === 'image/png') return '.png';
    if (mime === 'image/webp') return '.webp';
    return '.jpg';
  }

  function guessImageMimeFromName(name) {
    const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
    const ext = m ? m[1].toLowerCase() : '';
    if (ext === 'jpg' || ext === 'jpeg' || ext === 'jfif') return 'image/jpeg';
    if (ext === 'png') return 'image/png';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'bmp') return 'image/bmp';
    if (ext === 'avif') return 'image/avif';
    if (ext === 'heic' || ext === 'heif') return 'image/heic';
    return '';
  }

  function looksLikeImageFile(file) {
    if (!file) return false;
    const type = normalizeImageMime(file.type) || guessImageMimeFromName(file.name);
    if (type && type.startsWith('image/')) return true;
    return Boolean(guessImageMimeFromName(file.name));
  }

  /* Keeps the upload filename extension consistent with the real MIME type
     so the server's extension↔MIME validation never rejects a valid photo. */
  function uploadNameForMime(name, mime) {
    const raw = String(name || 'product-image');
    const base = raw.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 80) || 'product-image';
    return `${base}${imageExtensionForMime(mime)}`;
  }

  /* Ensures the multipart part carries an explicit image/* Content-Type even
     when the OS reported an empty/aliased MIME type for the picked file. */
  function asUploadableImageFile(blob, mime, name) {
    if (!blob) return null;
    const targetMime = normalizeImageMime(mime) || 'image/jpeg';
    const current = normalizeImageMime(blob.type);
    if (current === targetMime && typeof File !== 'undefined' && blob instanceof File) return blob;
    const fileName = name || uploadNameForMime(blob.name || 'product-image', targetMime);
    try {
      return new File([blob], fileName, { type: targetMime, lastModified: Date.now() });
    } catch {
      try { return blob.slice(0, blob.size, targetMime); } catch { return blob; }
    }
  }

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      let url = '';
      try { url = URL.createObjectURL(file); } catch { reject(new Error('Could not read the image file.')); return; }
      const img = new Image();
      img.onload = () => {
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        resolve(img);
      };
      img.onerror = () => {
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        reject(new Error('That file could not be read as an image.'));
      };
      img.src = url;
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('Could not read the image file.'));
      reader.readAsDataURL(file);
    });
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve) => {
      try {
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((blob) => resolve(blob || null), type, quality);
          return;
        }
      } catch { /* fall through */ }
      resolve(null);
    });
  }

  async function optimizeCatalogImageFile(file) {
    if (!file) throw new Error('No image selected.');
    if (!file.size) throw new Error('That image file is empty.');
    const normalizedType = normalizeImageMime(file.type) || guessImageMimeFromName(file.name);
    const allowedOriginal = CATALOG_IMAGE_ALLOWED_TYPES.includes(normalizedType);
    const originalResult = (extra = {}) => ({
      blob: file,
      name: file.name || uploadNameForMime('product-image', normalizedType || 'image/jpeg'),
      type: allowedOriginal ? normalizedType : 'image/jpeg',
      optimized: false,
      width: 0,
      height: 0,
      originalSize: file.size,
      optimizedSize: file.size,
      ...extra,
    });

    let img;
    try {
      img = await loadImageFile(file);
    } catch (error) {
      /* Allowed formats can still be uploaded untouched (server stores the
         original); non-JPEG/PNG/WEBP formats need canvas conversion. */
      if (allowedOriginal) return originalResult({ decodeFailed: true });
      throw new Error('This image format could not be read by the browser. Please choose a JPEG, PNG or WEBP photo.');
    }

    const width = Number(img.naturalWidth || img.width) || 0;
    const height = Number(img.naturalHeight || img.height) || 0;
    if (!width || !height) {
      if (allowedOriginal) return originalResult({ decodeFailed: true });
      throw new Error('This image has no readable dimensions.');
    }
    const longest = Math.max(width, height);
    const needsResize = longest > IMAGE_MAX_DIMENSION;
    const needsCompress = file.size > IMAGE_OPTIMIZE_THRESHOLD_BYTES;
    const needsConvert = !allowedOriginal;

    /* Small / medium, already-crisp JPEG/PNG/WEBP → untouched original. */
    if (!needsResize && !needsCompress && !needsConvert) {
      return {
        blob: file,
        name: file.name || uploadNameForMime('product-image', normalizedType),
        type: normalizedType,
        optimized: false,
        width,
        height,
        originalSize: file.size,
        optimizedSize: file.size,
      };
    }

    const scale = needsResize && longest > 0 ? IMAGE_MAX_DIMENSION / longest : 1;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (allowedOriginal) return originalResult({ width, height, decodeFailed: true });
      throw new Error('Canvas image processing is unavailable in this browser.');
    }
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);

    /* JPEG stays JPEG; PNG/WEBP prefer WEBP (alpha-safe). 0.92 quality. */
    let preferredType = normalizedType === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    let blob = await canvasToBlob(canvas, preferredType, IMAGE_OPTIMIZE_QUALITY);
    if (!blob && preferredType === 'image/webp') {
      preferredType = 'image/jpeg';
      blob = await canvasToBlob(canvas, 'image/jpeg', IMAGE_OPTIMIZE_QUALITY);
    }
    if (!blob) {
      if (allowedOriginal) return originalResult({ width, height, decodeFailed: true });
      throw new Error('The browser could not encode this image for upload.');
    }
    /* Respect what the browser actually encoded (older browsers may ignore
       the WEBP request and return PNG; fall back to JPEG when lighter). */
    let outputType = /^image\/(jpeg|webp|png)$/.test(String(blob.type || '')) ? normalizeImageMime(blob.type) : preferredType;
    if (preferredType === 'image/webp' && outputType !== 'image/webp') {
      const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', IMAGE_OPTIMIZE_QUALITY);
      if (jpegBlob && jpegBlob.size < blob.size) {
        blob = jpegBlob;
        outputType = 'image/jpeg';
      }
    }
    /* If no resize/conversion was needed and the re-encode grew the file,
       keep the original bytes so quality is never reduced for nothing. */
    if (!needsResize && !needsConvert && blob.size >= file.size) {
      return {
        blob: file,
        name: file.name || uploadNameForMime('product-image', normalizedType),
        type: normalizedType,
        optimized: false,
        width,
        height,
        originalSize: file.size,
        optimizedSize: file.size,
      };
    }
    return {
      blob,
      name: uploadNameForMime(file.name || 'product-image', outputType),
      type: outputType,
      optimized: true,
      width: targetW,
      height: targetH,
      originalSize: file.size,
      optimizedSize: blob.size,
      resized: needsResize,
    };
  }

  /* ---- Inline image status / error UI inside the product drawer -------- */
  function clearCatalogImageFeedback() {
    if (dom.catalogImageStatus) {
      dom.catalogImageStatus.hidden = true;
      dom.catalogImageStatus.textContent = '';
      dom.catalogImageStatus.classList.remove('is-success', 'is-warning', 'is-busy');
    }
    if (dom.catalogImageError) {
      dom.catalogImageError.hidden = true;
      dom.catalogImageError.textContent = '';
    }
  }

  function showCatalogImageStatus(text, tone = 'info') {
    if (dom.catalogImageError) {
      dom.catalogImageError.hidden = true;
      dom.catalogImageError.textContent = '';
    }
    if (!dom.catalogImageStatus) return;
    dom.catalogImageStatus.textContent = String(text || '');
    dom.catalogImageStatus.hidden = false;
    dom.catalogImageStatus.classList.remove('is-success', 'is-warning', 'is-busy');
    if (tone === 'success') dom.catalogImageStatus.classList.add('is-success');
    else if (tone === 'warning') dom.catalogImageStatus.classList.add('is-warning');
    else if (tone === 'busy') dom.catalogImageStatus.classList.add('is-busy');
  }

  function showCatalogImageError(text) {
    if (dom.catalogImageStatus) {
      dom.catalogImageStatus.hidden = true;
      dom.catalogImageStatus.textContent = '';
      dom.catalogImageStatus.classList.remove('is-success', 'is-warning', 'is-busy');
    }
    if (!dom.catalogImageError) return;
    dom.catalogImageError.textContent = String(text || '');
    dom.catalogImageError.hidden = false;
  }

  function showCatalogFormError(text) {
    if (!dom.catalogFormError) return;
    dom.catalogFormError.textContent = String(text || '');
    dom.catalogFormError.hidden = false;
  }

  function clearCatalogFormError() {
    if (!dom.catalogFormError) return;
    dom.catalogFormError.hidden = true;
    dom.catalogFormError.textContent = '';
  }

  function revokeCatalogPreviewUrl(url) {
    if (!url || !/^blob:/i.test(String(url))) return;
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }

  function clearCatalogPendingSelection({ hidePreview = true } = {}) {
    const pending = state.catalogPendingImage;
    if (pending) revokeCatalogPreviewUrl(pending.previewUrl);
    state.catalogPendingImage = null;
    state.catalogImageOptimizing = false;
    state.catalogImageTask = null;
    state.catalogImageSelectionSeq += 1;
    if (dom.catalogImageInput) {
      dom.catalogImageInput.value = '';
      dom.catalogImageInput.disabled = false;
    }
    if (dom.catalogImageUploadZone) {
      dom.catalogImageUploadZone.classList.remove('is-busy', 'is-dragover');
      dom.catalogImageUploadZone.removeAttribute('aria-busy');
    }
    if (dom.catalogImageClearBtn) dom.catalogImageClearBtn.hidden = true;
    if (dom.catalogImagePreviewMeta) {
      dom.catalogImagePreviewMeta.textContent = state.catalogExistingImageUrl ? 'Current image' : '';
    }
    if (hidePreview) {
      const existing = safeImage(state.catalogExistingImageUrl);
      if (existing && dom.catalogImagePreview && dom.catalogImagePreviewWrap) {
        dom.catalogImagePreview.src = existing;
        dom.catalogImagePreviewWrap.hidden = false;
      } else if (dom.catalogImagePreview && dom.catalogImagePreviewWrap) {
        dom.catalogImagePreview.removeAttribute('src');
        dom.catalogImagePreviewWrap.hidden = true;
      }
    }
  }

  function resetCatalogImagePicker() {
    clearCatalogPendingSelection({ hidePreview: true });
    state.catalogExistingImageUrl = '';
    clearCatalogImageFeedback();
    clearCatalogFormError();
    if (dom.catalogImagePreview) dom.catalogImagePreview.removeAttribute('src');
    if (dom.catalogImagePreviewMeta) dom.catalogImagePreviewMeta.textContent = '';
    if (dom.catalogImagePreviewWrap) dom.catalogImagePreviewWrap.hidden = true;
  }

  /* The `change` handler entry point: ALWAYS shows a live preview and stores
     the selected file immediately, then optimizes in the background. */
  async function processCatalogImageFile(file) {
    if (!file) {
      showCatalogImageError('No image file was selected. Please try again.');
      return;
    }
    clearCatalogFormError();
    if (!looksLikeImageFile(file)) {
      showCatalogImageError('That file is not an image. Please choose a JPEG, PNG or WEBP photo.');
      toast('That file is not an image. Please choose a JPEG, PNG or WEBP photo.', true);
      if (dom.catalogImageInput) dom.catalogImageInput.value = '';
      return;
    }

    const previous = state.catalogPendingImage;
    if (previous) revokeCatalogPreviewUrl(previous.previewUrl);
    const selectionId = state.catalogImageSelectionSeq + 1;
    state.catalogImageSelectionSeq = selectionId;

    const normalizedType = normalizeImageMime(file.type) || guessImageMimeFromName(file.name);
    const allowedOriginal = CATALOG_IMAGE_ALLOWED_TYPES.includes(normalizedType);
    const displayName = file.name || 'image';

    /* 1 · Live preview FIRST (object URL; FileReader as backup if needed). */
    let previewUrl = '';
    try { previewUrl = URL.createObjectURL(file); } catch { previewUrl = ''; }
    const pending = {
      selectionId,
      originalFile: file,
      uploadFile: allowedOriginal
        ? asUploadableImageFile(file, normalizedType, uploadNameForMime(displayName, normalizedType))
        : null,
      uploadType: allowedOriginal ? normalizedType : '',
      uploadName: uploadNameForMime(displayName, allowedOriginal ? normalizedType : (normalizedType || 'image/jpeg')),
      previewUrl,
      optimized: false,
      width: 0,
      height: 0,
      originalSize: file.size || 0,
      optimizedSize: file.size || 0,
      decodeFailed: false,
    };
    state.catalogPendingImage = pending;
    state.catalogImageOptimizing = true;

    if (dom.catalogImagePreview && dom.catalogImagePreviewWrap) {
      if (previewUrl) {
        dom.catalogImagePreview.src = previewUrl;
        dom.catalogImagePreviewWrap.hidden = false;
      } else {
        readFileAsDataUrl(file).then((dataUrl) => {
          if (state.catalogPendingImage !== pending || !dataUrl) return;
          pending.previewUrl = dataUrl;
          dom.catalogImagePreview.src = dataUrl;
          dom.catalogImagePreviewWrap.hidden = false;
        }).catch(() => { /* inline status below still reports the selection */ });
      }
    }
    if (dom.catalogImagePreviewMeta) {
      dom.catalogImagePreviewMeta.textContent = `${displayName} · ${formatFileSize(file.size || 0)}`;
    }
    if (dom.catalogImageClearBtn) dom.catalogImageClearBtn.hidden = false;
    if (dom.catalogImageUploadZone) {
      dom.catalogImageUploadZone.classList.add('is-busy');
      dom.catalogImageUploadZone.setAttribute('aria-busy', 'true');
    }
    showCatalogImageStatus(`Selected ${displayName} (${formatFileSize(file.size || 0)}) — preparing preview…`, 'busy');

    const task = (async () => {
      try {
        const optimized = await optimizeCatalogImageFile(file);
        if (state.catalogPendingImage !== pending) return;
        const outType = normalizeImageMime(optimized.type) || normalizedType;
        pending.uploadType = outType;
        pending.uploadName = uploadNameForMime(optimized.name || displayName, outType);
        pending.uploadFile = asUploadableImageFile(optimized.blob || file, outType, pending.uploadName);
        pending.optimized = Boolean(optimized.optimized);
        pending.width = optimized.width || 0;
        pending.height = optimized.height || 0;
        pending.optimizedSize = Number(optimized.optimizedSize) || file.size || 0;
        pending.decodeFailed = Boolean(optimized.decodeFailed);

        if (dom.catalogImagePreviewMeta) {
          const dims = pending.width && pending.height ? ` · ${pending.width}×${pending.height}px` : '';
          dom.catalogImagePreviewMeta.textContent = `${pending.uploadName} · ${formatFileSize(pending.optimizedSize || pending.originalSize)}${dims}`;
        }
        if (pending.optimized) {
          showCatalogImageStatus(
            `Selected ${displayName} — optimized ${formatFileSize(pending.originalSize)} → ${formatFileSize(pending.optimizedSize)}, ready to save.`,
            'success',
          );
        } else if (pending.decodeFailed) {
          showCatalogImageStatus(
            `Selected ${displayName} — preview/optimization is unavailable for this file; the original will still be uploaded on save.`,
            'warning',
          );
        } else {
          showCatalogImageStatus(
            `Selected ${displayName} (${formatFileSize(pending.originalSize)}) — original quality kept, ready to save.`,
            'success',
          );
        }
      } catch (error) {
        if (state.catalogPendingImage !== pending) return;
        const reason = (error && error.message) || 'optimization failed';
        if (allowedOriginal) {
          /* Keep the selected original file for upload if optimization is not applied. */
          pending.uploadType = normalizedType;
          pending.uploadName = uploadNameForMime(displayName, normalizedType);
          pending.uploadFile = asUploadableImageFile(file, normalizedType, pending.uploadName);
          pending.optimized = false;
          pending.optimizedSize = file.size || 0;
          showCatalogImageStatus(
            `Selected ${displayName} (${formatFileSize(file.size || 0)}) — optimization skipped (${reason}). The original file will be uploaded.`,
            'warning',
          );
        } else {
          pending.uploadFile = null;
          const message = `Could not prepare "${displayName}" (${reason}). Please choose a JPEG, PNG or WEBP photo.`;
          showCatalogImageError(message);
          toast(message, true);
        }
      } finally {
        if (state.catalogPendingImage === pending) {
          state.catalogImageOptimizing = false;
          if (dom.catalogImageUploadZone) {
            dom.catalogImageUploadZone.classList.remove('is-busy');
            dom.catalogImageUploadZone.removeAttribute('aria-busy');
          }
        }
      }
    })();
    state.catalogImageTask = task;
    await task;
  }

  async function handleCatalogImageUpload(event) {
    const input = (event && event.target) || dom.catalogImageInput;
    if (!input || !input.files || !input.files.length) {
      showCatalogImageError('No image file was selected. Please try again.');
      return;
    }
    const file = input.files[0];
    /* Clear the native input value right after capturing the file so picking
       the exact same photo again still fires `change`. The File object lives
       in state.catalogPendingImage until the product is saved or cleared. */
    try { input.value = ''; } catch { /* ignore */ }
    await processCatalogImageFile(file);
  }

  function handleCatalogImageDrop(event) {
    event.preventDefault();
    if (dom.catalogImageUploadZone) dom.catalogImageUploadZone.classList.remove('is-dragover');
    const dt = event.dataTransfer;
    const file = dt && dt.files && dt.files.length ? dt.files[0] : null;
    if (file) processCatalogImageFile(file);
  }


  /* ---- Catalog filter handlers --------------------------------------- */
  function setCatalogCategory(value) {
    if (!state.catalogFilter) state.catalogFilter = { category: 'all', season: 'all', search: '' };
    const next = normalizeCatalogFilterCategory(value);
    state.catalogFilter.category = next;
    state.catalogPage = 1;
    state.lastFilterAt = Date.now();
    clearTimeout(state.catalogSearchTimer);
    state.catalogSearchTimer = null;
    if (dom.catalogCategoryFilter) {
      const options = catalogFilterCategoryOptions(next);
      if (dom.catalogCategoryFilter.innerHTML !== options) dom.catalogCategoryFilter.innerHTML = options;
      dom.catalogCategoryFilter.value = next;
    }
    applyCatalogLocalView();
    renderCatalog();
  }

  function setCatalogPage(page) {
    const total = Math.max(0, Number(state.catalogTotal) || 0);
    const pages = Math.max(1, Number(state.catalogPages) || Math.ceil(total / state.catalogPageSize) || 1);
    const next = Math.min(pages, Math.max(1, Number.parseInt(String(page), 10) || 1));
    if (next === state.catalogPage) return;
    state.catalogPage = next;
    state.lastFilterAt = Date.now();
    applyCatalogLocalView();
    renderCatalogTable();
    renderCatalogPagination();
  }

  function setCatalogPageSize(value) {
    const size = Number.parseInt(String(value), 10);
    const next = CATALOG_PAGE_SIZES.includes(size) ? size : CATALOG_PAGE_SIZE_DEFAULT;
    if (next === state.catalogPageSize) return;
    state.catalogPageSize = next;
    state.catalogPage = 1;
    state.lastFilterAt = Date.now();
    applyCatalogLocalView();
    renderCatalogTable();
    renderCatalogPagination();
  }

  function bindCatalogFilterEvents() {
    if (dom.catalogCategoryFilter) {
      dom.catalogCategoryFilter.addEventListener('change', (e) => {
        setCatalogCategory(e.target.value);
      });
    }
    if (dom.catalogSeasonFilter) {
      dom.catalogSeasonFilter.addEventListener('change', (e) => {
        const value = String(e.target.value || 'all');
        state.catalogFilter.season = value === 'all' || CATALOG_FILTER_SEASONS.includes(value) ? value : 'all';
        dom.catalogSeasonFilter.value = state.catalogFilter.season;
        state.catalogPage = 1;
        state.lastFilterAt = Date.now();
        clearTimeout(state.catalogSearchTimer);
        state.catalogSearchTimer = null;
        applyCatalogLocalView();
        renderCatalog();
      });
    }
    if (dom.catalogCategoryChips) {
      dom.catalogCategoryChips.addEventListener('click', (event) => {
        const chip = event.target.closest('[data-cat-chip]');
        if (!chip) return;
        event.preventDefault();
        setCatalogCategory(chip.getAttribute('data-cat-chip'));
      });
    }
    if (dom.catalogSearch) {
      dom.catalogSearch.addEventListener('input', (e) => {
        state.catalogFilter.search = String(e.target.value || '');
        state.catalogPage = 1;
        state.lastFilterAt = Date.now();
        clearTimeout(state.catalogSearchTimer);
        state.catalogSearchTimer = setTimeout(() => {
          state.catalogSearchTimer = null;
          state.lastFilterAt = Date.now();
          applyCatalogLocalView();
          renderCatalogTable();
          renderCatalogPagination();
          renderCatalogChips();
        }, CATALOG_SEARCH_DEBOUNCE_MS);
      });
    }
    if (dom.catalogPrevPage) {
      dom.catalogPrevPage.addEventListener('click', () => setCatalogPage(state.catalogPage - 1));
    }
    if (dom.catalogNextPage) {
      dom.catalogNextPage.addEventListener('click', () => setCatalogPage(state.catalogPage + 1));
    }
    if (dom.catalogPageSize) {
      dom.catalogPageSize.addEventListener('change', (e) => setCatalogPageSize(e.target.value));
    }
  }

  function bindCatalogTableEvents() {
    if (!dom.catalogProductsTbody) return;
    dom.catalogProductsTbody.addEventListener('click', (event) => {
      const editBtn = event.target.closest('[data-cat-edit]');
      if (editBtn) {
        event.stopPropagation();
        const id = editBtn.getAttribute('data-cat-edit');
        const product = findCatalogProduct(id);
        if (product) openCatalogProductDrawer('edit', product);
        return;
      }
      const cancelBtn = event.target.closest('[data-cat-cancel]');
      if (cancelBtn) {
        event.stopPropagation();
        closeCatalogProductDrawer();
        return;
      }
      const delBtn = event.target.closest('[data-cat-delete]');
      if (delBtn) {
        event.stopPropagation();
        const id = delBtn.getAttribute('data-cat-delete');
        const product = findCatalogProduct(id);
        if (product) deleteCatalogProduct(id);
        return;
      }
      const form = event.target.closest('.adm-cat-edit-form');
      if (form) {
        event.preventDefault();
        event.stopPropagation();
        const id = form.getAttribute('id').replace(/^admCatEditForm-/, '');
        const product = findCatalogProduct(id);
        if (!product) return;
        const data = collectCatalogFormData(form);
        if (!data) return;
        data.id = id;
        saveCatalogProduct(data);
        closeCatalogProductDrawer();
        return;
      }
      const row = event.target.closest('tr[data-cat-row]');
      if (row && !row.classList.contains('adm-cat-editing')) {
        const id = row.getAttribute('data-cat-row');
        const product = findCatalogProduct(id);
        if (product) openCatalogProductDrawer('edit', product);
      }
    });
  }

  function bindCatalogBackupListEvents() {
    if (dom.catalogBackupSearch) {
      dom.catalogBackupSearch.addEventListener('input', (e) => {
        state.catalogBackupSearch = String(e.target.value || '');
        state.catalogBackupPage = 1;
        if (state.catalogBackupSearchTimer) {
          clearTimeout(state.catalogBackupSearchTimer);
          state.catalogBackupSearchTimer = null;
        }
        state.catalogBackupSearchTimer = setTimeout(() => {
          state.catalogBackupSearchTimer = null;
          renderCatalogBackupList();
        }, CATALOG_BACKUP_SEARCH_DEBOUNCE_MS);
      });
    }
    if (dom.catalogBackupPrev) {
      dom.catalogBackupPrev.addEventListener('click', () => {
        if (state.catalogBackupPage <= 1) return;
        state.catalogBackupPage -= 1;
        renderCatalogBackupList();
      });
    }
    if (dom.catalogBackupNext) {
      dom.catalogBackupNext.addEventListener('click', () => {
        state.catalogBackupPage += 1;
        renderCatalogBackupList();
      });
    }
    if (!dom.catalogSnapshotsList) return;
    dom.catalogSnapshotsList.addEventListener('click', (event) => {
      const restoreBtn = event.target.closest('[data-cat-bk-restore]');
      if (restoreBtn) {
        if (restoreBtn.disabled) return;
        event.stopPropagation();
        const id = restoreBtn.getAttribute('data-cat-bk-restore');
        if (id) restoreBackupStorageItem(id);
        return;
      }
      const removeBtn = event.target.closest('[data-cat-bk-remove]');
      if (removeBtn) {
        if (removeBtn.disabled) return;
        event.stopPropagation();
        const id = removeBtn.getAttribute('data-cat-bk-remove');
        if (id) removeBackupStorageItem(id);
      }
    });
  }

  /* ---- Catalog view switching ---------------------------------------- */
  function switchCatalogView(view) {
    state.catalogView = view === CATALOG_VIEW_SNAPSHOTS ? CATALOG_VIEW_SNAPSHOTS : CATALOG_VIEW_PRODUCTS;
    renderCatalog();
  }

  /* ---- Integrate catalog into the global render flow ----------------- */
  const origRenderAll = renderAll;
  renderAll = function () {
    origRenderAll();
    if (state.view === 'catalog') renderCatalog();
  };

  /* Catalog state is intentionally NOT cleared here: a 401/403 auth reset or
     any dashboard reset must never wipe rendered catalog rows or counts. */

  async function loadCatalogData(options = {}) {
    if (!session || state.view !== 'catalog') return syncPromise;
    const manual = Boolean(options && options.manual);
    /* Hard single-flight lock: every caller shares the active syncPromise. */
    if (syncPromise || state.catalogLoading || state.catalogSyncing) return syncPromise;
    const now = Date.now();
    /* Non-manual (auto/background/view) syncs wait at least 10s after the
       previous sync. Manual refresh/retry clicks may run immediately. */
    if (!manual && now - lastCatalogSyncAt < CATALOG_NON_MANUAL_SYNC_GAP_MS) return syncPromise;
    lastCatalogSyncAt = now;
    state.catalogLoading = true;
    state.catalogSyncing = true;
    const seq = ++catalogSyncSeq;
    const hasRenderedItems = catalogSourceList().length > 0;
    /* Never flash "Syncing live data…" over already-rendered rows. */
    if (!hasRenderedItems) {
      setSyncState('syncing');
      hideError();
    }
    let promise = null;
    promise = (async () => {
      try {
        /* Read-only load. Never auto-import/seed from render or state change:
           the server seeds an empty table on GET, and manual "Import / Sync
           Default Catalog" remains the only client-triggered write sync. */
        const res = await fetchCatalog();
        if (seq !== catalogSyncSeq || !session || state.view !== 'catalog') return;
        if (res === null) return;
        state.lastSync = new Date();
        renderCatalog();
        renderNavCounts();
        /* Backup Storage is secondary — load after products render. */
        if (state.catalogBackupOpen) refreshCatalogBackupInfo();
        if (state.view === 'catalog') {
          hideError();
          setSyncState('live');
        }
      } catch (error) {
        if (seq !== catalogSyncSeq || !session) return;
        if (isAbortError(error)) return;
        if (error && (error.status === 401 || error.status === 403)) {
          handleAuthLost('Your admin session has expired — sign in again to manage the catalog.');
          return;
        }
        pauseAutoRefreshAfterFailure();
        const detail = (error && error.message) || 'Could not load the catalog from the FAEE server.';
        const offline = !error || !error.status || Number(error.status) >= 500;
        if (offline) {
          /* Last-known-good catalog cache: never wipe the table or show a fatal banner. */
          if (!catalogSourceList().length && hydrateCatalogFromCache()) state.catalogLoaded = true;
          state.catalogOffline = true;
          state.catalogError = catalogSourceList().length
            ? ''
            : `Backend offline / unreachable — ${detail}`;
          if (state.view === 'catalog') {
            hideError();
            setSyncState('cached');
          }
          renderCatalog();
          renderNavCounts();
          if (!catalogSourceList().length && state.catalogBackupOpen) renderCatalogBackupDrawer();
          return;
        }
        /* Non-network rejection (e.g. validation / not found): keep existing rows. */
        state.catalogError = detail;
        if (state.view === 'catalog') {
          setSyncState('error');
          if (!catalogSourceList().length) showError(detail);
        }
        renderCatalog();
        renderNavCounts();
      } finally {
        if (seq === catalogSyncSeq) {
          lastCatalogSyncAt = Date.now();
          state.catalogLoading = false;
          state.catalogSyncing = false;
          if (syncPromise === promise) syncPromise = null;
          if (catalogReloadPending) {
            catalogReloadPending = false;
            if (session && state.view === 'catalog') queueCatalogFetch(0);
          }
        }
      }
    })();
    syncPromise = promise;
    return syncPromise;
  }

  /* ---- Bind catalog UI events ---------------------------------------- */
  function bindCatalogEvents() {
    if (dom.catalogAddBtn) {
      dom.catalogAddBtn.addEventListener('click', () => openCatalogProductDrawer('add'));
    }
    if (dom.catalogAddCategoryBtn) {
      dom.catalogAddCategoryBtn.addEventListener('click', openCatalogCategoryDrawer);
    }
    if (dom.catalogCategoryDrawerClose) {
      dom.catalogCategoryDrawerClose.addEventListener('click', closeCatalogCategoryDrawer);
    }
    if (dom.catalogCategoryDrawerCancel) {
      dom.catalogCategoryDrawerCancel.addEventListener('click', closeCatalogCategoryDrawer);
    }
    if (dom.catalogCategoryDrawerBackdrop) {
      dom.catalogCategoryDrawerBackdrop.addEventListener('click', closeCatalogCategoryDrawer);
    }
    if (dom.catalogAddedCategoriesList) {
      dom.catalogAddedCategoriesList.addEventListener('click', (event) => {
        const btn = event.target && event.target.closest ? event.target.closest('[data-category-remove]') : null;
        if (!btn) return;
        event.preventDefault();
        removeCatalogCategory(btn.getAttribute('data-category-remove'));
      });
    }
    if (dom.catalogBackupBtn) {
      dom.catalogBackupBtn.addEventListener('click', openCatalogBackupDrawer);
    }
    if (dom.catalogBackupDrawerClose) {
      dom.catalogBackupDrawerClose.addEventListener('click', closeCatalogBackupDrawer);
    }
    if (dom.catalogBackupDrawerBackdrop) {
      dom.catalogBackupDrawerBackdrop.addEventListener('click', closeCatalogBackupDrawer);
    }
    if (dom.catalogRestoreLatestBtn) {
      dom.catalogRestoreLatestBtn.addEventListener('click', restoreLatestBackup);
    }
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' && event.key !== 'Esc') return;
      if (state.catalogBackupOpen) {
        event.preventDefault();
        closeCatalogBackupDrawer();
        return;
      }
      if (dom.catalogCategoryDrawer && dom.catalogCategoryDrawer.classList.contains('is-open')) {
        event.preventDefault();
        closeCatalogCategoryDrawer();
        return;
      }
      if (state.catalogEditing && dom.catalogProductDrawer && dom.catalogProductDrawer.classList.contains('is-open')) {
        event.preventDefault();
        closeCatalogProductDrawer();
      }
    });
    if (dom.catalogProductDrawerClose) {
      dom.catalogProductDrawerClose.addEventListener('click', closeCatalogProductDrawer);
    }
    if (dom.catalogProductDrawerCancel) {
      dom.catalogProductDrawerCancel.addEventListener('click', closeCatalogProductDrawer);
    }
    if (dom.catalogProductDrawerBackdrop) {
      dom.catalogProductDrawerBackdrop.addEventListener('click', closeCatalogProductDrawer);
    }
    if (dom.catalogProductForm) {
      dom.catalogProductForm.addEventListener('submit', handleCatalogFormSubmit);
    }
    if (dom.catalogImageInput) {
      dom.catalogImageInput.addEventListener('change', handleCatalogImageUpload);
    }
    if (dom.catalogImageUploadZone && dom.catalogImageInput) {
      /* Explicit click → native file picker. Guard against the programmatic
         input.click() bubbling back into this handler (target === input). */
      dom.catalogImageUploadZone.addEventListener('click', (event) => {
        const input = dom.catalogImageInput;
        if (!input || event.target === input) return;
        event.preventDefault();
        input.click();
      });
      dom.catalogImageUploadZone.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
        event.preventDefault();
        dom.catalogImageInput.click();
      });
      dom.catalogImageUploadZone.addEventListener('dragover', (event) => {
        event.preventDefault();
        dom.catalogImageUploadZone.classList.add('is-dragover');
      });
      dom.catalogImageUploadZone.addEventListener('dragleave', () => {
        dom.catalogImageUploadZone.classList.remove('is-dragover');
      });
      dom.catalogImageUploadZone.addEventListener('drop', handleCatalogImageDrop);
    }
    if (dom.catalogImageClearBtn) {
      dom.catalogImageClearBtn.addEventListener('click', () => {
        clearCatalogPendingSelection({ hidePreview: true });
        clearCatalogImageFeedback();
        showCatalogImageStatus(state.catalogExistingImageUrl
          ? 'Selected file cleared — the current image will be kept when you save.'
          : 'Selected file cleared. Choose an image to upload.', 'info');
      });
    }
    if (dom.catalogImageUrlField) {
      dom.catalogImageUrlField.addEventListener('input', () => {
        const url = String(dom.catalogImageUrlField.value || '').trim();
        if (dom.catalogImageUrl) dom.catalogImageUrl.value = url;
        /* Typing a URL replaces any pending file selection. */
        if (state.catalogPendingImage) {
          clearCatalogPendingSelection({ hidePreview: true });
          clearCatalogImageFeedback();
        }
        const img = safeImage(url);
        if (dom.catalogImagePreview && dom.catalogImagePreviewWrap) {
          if (img) {
            dom.catalogImagePreview.src = img;
            dom.catalogImagePreviewWrap.hidden = false;
            if (dom.catalogImagePreviewMeta) dom.catalogImagePreviewMeta.textContent = 'Image URL preview';
          } else {
            dom.catalogImagePreview.removeAttribute('src');
            dom.catalogImagePreviewWrap.hidden = true;
            if (dom.catalogImagePreviewMeta) dom.catalogImagePreviewMeta.textContent = '';
          }
        }
      });
    }
    if (dom.catalogProductCategory) {
      dom.catalogProductCategory.addEventListener('change', () => syncCatalogProductSubcategory(''));
    }
    if (dom.catalogCategoryForm) {
      dom.catalogCategoryForm.addEventListener('submit', handleCatalogCategoryFormSubmit);
    }
    if (dom.catalogCategoryImageInput) {
      dom.catalogCategoryImageInput.addEventListener('change', handleCatalogCategoryImageUpload);
    }
    if (dom.catalogCategoryImageUploadZone && dom.catalogCategoryImageInput) {
      dom.catalogCategoryImageUploadZone.addEventListener('click', (event) => {
        const input = dom.catalogCategoryImageInput;
        if (!input || event.target === input) return;
        event.preventDefault();
        input.click();
      });
      dom.catalogCategoryImageUploadZone.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
        event.preventDefault();
        dom.catalogCategoryImageInput.click();
      });
      dom.catalogCategoryImageUploadZone.addEventListener('dragover', (event) => {
        event.preventDefault();
        dom.catalogCategoryImageUploadZone.classList.add('is-dragover');
      });
      dom.catalogCategoryImageUploadZone.addEventListener('dragleave', () => {
        dom.catalogCategoryImageUploadZone.classList.remove('is-dragover');
      });
      dom.catalogCategoryImageUploadZone.addEventListener('drop', handleCatalogCategoryImageDrop);
    }
    if (dom.catalogCategoryImageClearBtn) {
      dom.catalogCategoryImageClearBtn.addEventListener('click', () => {
        resetCatalogCategoryImagePicker();
        showCatalogCategoryImageStatus('Selected image cleared. Choose a hero image to save this category.', 'info');
      });
    }
    bindCatalogFilterEvents();
    bindCatalogTableEvents();
    bindCatalogBackupListEvents();

    /* Catalog nav items are already bound once in bindEvents() via
       [data-view] — no duplicate listeners here. */

    /* Catalog view switch buttons (inside the view) */
    document.querySelectorAll('[data-cat-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchCatalogView(btn.getAttribute('data-cat-view'));
      });
    });

    /* No visibilitychange-triggered catalog sync: opening the tab or an empty
       state must not self-retrigger fetching. Manual refresh or opt-in
       auto-refresh (paused while hidden) are the only triggers. */
  }

  /* Ensure catalog tab is added to nav rendering. Only a real view change
     into catalog starts a load; never re-sync just because setView re-ran. */
  const origSetView = setView;
  setView = function (view, opts = {}) {
    const previousView = state.view;
    const result = origSetView.call(this, view, opts);
    if (view === 'catalog') {
      if (previousView !== 'catalog') {
        if (state.catalogLoaded) renderCatalog();
        else loadCatalogData({ manual: false });
      }
    } else {
      cancelCatalogSync();
    }
    return result;
  };

  /* Add catalog to init's bind calls */
  const origInit = init;
  init = function () {
    origInit();
    bindCatalogEvents();
    /* Make sure catalog nav item gets an id for selection */
    const catBtn = document.querySelector('[data-view="catalog"]');
    if (catBtn && !catBtn.id) catBtn.id = 'navCatalog';
  };

  /* ---- Image Buffer shim for browsers without Buffer ----------------- */
  if (typeof Buffer === 'undefined') {
    window.Buffer = {
      from: (data, encoding) => {
        if (encoding === 'base64') {
          const bin = atob(data.replace(/[^A-Za-z0-9+/=]/g, ''));
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          return bytes;
        }
        return new Uint8Array(data);
      },
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();

