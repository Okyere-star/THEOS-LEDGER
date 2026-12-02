
import {
    login,
    getAuthenticatedUser,
    logout
} from "./auth.js";

import {
    showReceipt,
    printReceipt
} from "./receipts.js";

import {
    calculateProfitAndLoss,
    calculateCashBalances,
    isWithinRange
} from "./reports.js";

/* =========================================================
   THEOS LEDGER
   Main application controller
   ========================================================= */

const db = window.supabaseClient;

const $ = id => document.getElementById(id);

const money = value =>
    new Intl.NumberFormat("en-GH", {
        style: "currency",
        currency: "GHS",
        minimumFractionDigits: 2
    }).format(Number(value || 0));

const escapeHTML = value =>
    String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[character]);

const dateText = value =>
    value ? new Date(value).toLocaleDateString("en-GH") : "N/A";

const dateTimeText = value =>
    value ? new Date(value).toLocaleString("en-GH") : "N/A";

const sum = values =>
    values.reduce((total, value) => total + Number(value || 0), 0);

const PAYMENT_METHODS = [
    "cash",
    "mtn_momo",
    "telecel_cash",
    "bank_transfer"
];

let currentUser = null;
let currentBranch = null;

let services = [];
let sales = [];
let saleItems = [];
let payments = [];
let expenses = [];
let refunds = [];
let customers = [];
let categories = [];
let openingBalances = [];
let settings = {};

let cachedCashbook = [];
let charts = {};

/* =========================================================
   GENERAL HELPERS
   ========================================================= */

function notify(message, isError = false) {
    const toast = $("toast");

    if (!toast) {
        console.log(message);
        return;
    }

    toast.textContent = message;
    toast.classList.add("show");

    if (isError) {
        toast.classList.add("error");
    } else {
        toast.classList.remove("error");
    }

    setTimeout(() => {
        toast.classList.remove("show", "error");
    }, 4000);
}

async function safeAction(callback) {
    try {
        await callback();
    } catch (error) {
        console.error(error);
        notify(error.message || "An unexpected error occurred.", true);
    }
}

function amountInput(value) {
    const amount = Number(value);

    if (!Number.isFinite(amount) || amount < 0) {
        throw new Error("Enter a valid amount.");
    }

    return Math.round(amount * 100) / 100;
}

function localDate() {
    const date = new Date();
    const local = new Date(
        date.getTime() - date.getTimezoneOffset() * 60000
    );

    return local.toISOString().slice(0, 10);
}

function setText(id, value) {
    const element = $(id);
    if (element) element.textContent = value;
}

function setValue(id, value) {
    const element = $(id);
    if (element) element.value = value ?? "";
}

function addListener(id, event, callback) {
    const element = $(id);

    if (element) {
        element.addEventListener(event, callback);
    }
}

function salePaymentTotal(saleId) {
    return sum(
        payments
            .filter(payment => payment.sale_id === saleId)
            .map(payment => payment.amount)
    );
}

function saleRefundTotal(saleId) {
    return sum(
        refunds
            .filter(refund => refund.sale_id === saleId)
            .map(refund => refund.amount)
    );
}

/*
 * Refunds reduce the net sale value and cash received.
 * They do not create a new customer debt.
 */
function saleOutstanding(sale) {
    if (sale.status !== "completed") return 0;

    return Math.max(
        0,
        Number(sale.total_amount) - salePaymentTotal(sale.id)
    );
}

function saleStatus(sale) {
    if (sale.status === "cancelled") return "cancelled";

    const paid = salePaymentTotal(sale.id);
    const total = Number(sale.total_amount);

    if (paid >= total) return "paid";
    if (paid > 0) return "partially_paid";

    return "unpaid";
}

function paymentMethodLabel(method) {
    return String(method || "")
        .replaceAll("_", " ")
        .toUpperCase();
}

function dateIsToday(value) {
    return new Date(value).toDateString() === new Date().toDateString();
}

function dateIsWithinDays(value, days) {
    const date = new Date(value);
    const start = new Date();

    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - days + 1);

    return date >= start && date <= new Date();
}

/* =========================================================
   MODAL MANAGEMENT
   ========================================================= */

function openModal(title, content) {
    setText("modalTitle", title);

    const body = $("modalBody");
    const overlay = $("modalOverlay");

    if (!body || !overlay) {
        throw new Error("The application modal could not be found.");
    }

    body.innerHTML = content;
    overlay.classList.remove("hidden");
}

function closeModal() {
    $("modalOverlay")?.classList.add("hidden");
}

function createReceiptModal() {
    if ($("receiptModal")) return;

    const modal = document.createElement("div");

    modal.id = "receiptModal";
    modal.className = "modal-overlay hidden";

    modal.innerHTML = `
        <div class="modal-card">
            <div class="modal-header">
                <h2>Sales Receipt</h2>
                <button type="button" id="closeReceipt">×</button>
            </div>

            <div class="modal-body" id="receiptContent"></div>

            <div class="modal-footer">
                <button type="button" id="printReceipt">
                    Print Receipt
                </button>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    addListener("closeReceipt", "click", () => {
        modal.classList.add("hidden");
    });

    addListener("printReceipt", "click", () => {
        safeAction(async () => printReceipt());
    });
}

/* =========================================================
   AUTHENTICATION
   ========================================================= */

async function initialize() {
    if (!db) {
        throw new Error(
            "Supabase is not configured. Check supabase-config.js."
        );
    }

    setText(
        "currentDate",
        new Date().toLocaleDateString("en-GH", {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric"
        })
    );

    setText("footerYear", new Date().getFullYear());

    createReceiptModal();

    addListener("loginForm", "submit", async event => {
        event.preventDefault();

        setText("loginMessage", "");

        try {
            const result = await login(
                $("loginEmail").value,
                $("loginPassword").value
            );

            currentUser = result;

            await enterApplication();
        } catch (error) {
            setText("loginMessage", error.message);
        }
    });

    addListener("logoutBtn", "click", async () => {
        await safeAction(async () => {
            await logout();
            location.reload();
        });
    });

    addListener("closeModalBtn", "click", closeModal);

    addListener("modalOverlay", "click", event => {
        if (event.target.id === "modalOverlay") {
            closeModal();
        }
    });

    const authenticated = await getAuthenticatedUser();

    if (authenticated) {
        currentUser = authenticated;
        await enterApplication();
    }

    registerNavigation();
    registerEvents();
    registerServiceWorker();
}

/* =========================================================
   APPLICATION ENTRY
   ========================================================= */

async function enterApplication() {
    $("loginScreen")?.classList.add("hidden");
    $("appScreen")?.classList.remove("hidden");

    setText(
        "adminEmail",
        currentUser.user.email || "Administrator"
    );

    await refreshAll();

    showPage("dashboard");
}

/* =========================================================
   BRANCH AND DATA LOADING
   ========================================================= */

async function loadBranch() {
    const { data, error } = await db
        .from("branches")
        .select("*")
        .order("branch_name");

    if (error) throw error;

    const available = (data || []).filter(branch =>
        branch.active !== false &&
        branch.is_active !== false
    );

    currentBranch =
        available.find(branch => branch.branch_code === "MAIN") ||
        available[0] ||
        null;

    if (!currentBranch) {
        throw new Error(
            "No active business branch was found."
        );
    }
}

function branchFilter(query) {
    if (currentBranch?.id) {
        return query.eq("branch_id", currentBranch.id);
    }

    return query;
}

async function loadServices() {
    const { data, error } = await db
        .from("services")
        .select("*")
        .eq("active", true)
        .order("service_name");

    if (error) throw error;

    services = data || [];
}

async function loadSales() {
    let query = db
        .from("sales")
        .select("*")
        .order("sale_date", { ascending: false });

    query = branchFilter(query);

    const { data, error } = await query;

    if (error) throw error;

    sales = data || [];

    const saleIds = sales.map(sale => sale.id);

    if (!saleIds.length) {
        saleItems = [];
        return;
    }

    const { data: items, error: itemError } = await db
        .from("sale_items")
        .select("*")
        .in("sale_id", saleIds);

    if (itemError) throw itemError;

    saleItems = items || [];
}

async function loadPayments() {
    const saleIds = sales.map(sale => sale.id);

    if (!saleIds.length) {
        payments = [];
        return;
    }

    const { data, error } = await db
        .from("payments")
        .select("*")
        .in("sale_id", saleIds)
        .order("payment_date", { ascending: false });

    if (error) throw error;

    payments = data || [];
}

async function loadRefunds() {
    const saleIds = sales.map(sale => sale.id);

    if (!saleIds.length) {
        refunds = [];
        return;
    }

    const { data, error } = await db
        .from("refunds")
        .select("*")
        .in("sale_id", saleIds);

    if (error) throw error;

    refunds = data || [];
}

async function loadExpenses() {
    let query = db
        .from("expenses")
        .select("*")
        .order("expense_date", { ascending: false });

    query = branchFilter(query);

    const { data, error } = await query;

    if (error) throw error;

    expenses = data || [];
}

async function loadCustomers() {
    const { data, error } = await db
        .from("customers")
        .select("*")
        .order("full_name");

    if (error) throw error;

    customers = data || [];
}

async function loadCategories() {
    const { data, error } = await db
        .from("expense_categories")
        .select("*")
        .eq("active", true)
        .order("category_name");

    if (error) throw error;

    categories = data || [];
}

async function loadSettings() {
    const { data, error } = await db
        .from("business_settings")
        .select("*")
        .eq("id", 1)
        .single();

    if (error) throw error;

    settings = data || {};
}

async function loadOpeningBalances() {
    let query = db
        .from("account_opening_balances")
        .select("*");

    query = branchFilter(query);

    const { data, error } = await query;

    if (error) throw error;

    openingBalances = data || [];
}

async function refreshAll() {
    await loadBranch();

    await Promise.all([
        loadServices(),
        loadCustomers(),
        loadCategories(),
        loadSettings(),
        loadSales(),
        loadExpenses(),
        loadOpeningBalances()
    ]);

    await Promise.all([
        loadPayments(),
        loadRefunds()
    ]);

    renderDashboard();
    renderSales();
    renderExpenses();
    renderPayments();
    renderCustomers();
    renderServices();
    renderSettings();
    renderOpeningBalances();
    renderReportsSummary();
    populateExpenseCategories();
}

/* =========================================================
   NAVIGATION
   ========================================================= */

function showPage(name) {
    document.querySelectorAll(".page").forEach(page => {
        page.classList.remove("active");
    });

    document.querySelectorAll(".nav-item").forEach(item => {
        item.classList.toggle(
            "active",
            item.dataset.page === name
        );
    });

    const page = $(name + "Page");

    if (!page) return;

    page.classList.add("active");

    const titles = {
        dashboard: "Dashboard",
        sales: "Sales Management",
        expenses: "Expense Management",
        customers: "Customer Management",
        services: "Services & Pricing",
        payments: "Payment Management",
        reports: "Financial Reports",
        settings: "Business Settings"
    };

    setText("pageTitle", titles[name] || name);

    $("sidebar")?.classList.remove("open");

    if (name === "reports") {
        generateReport();
    }
}

function registerNavigation() {
    document.querySelectorAll("[data-page]").forEach(button => {
        button.addEventListener("click", () => {
            showPage(button.dataset.page);
        });
    });

    addListener("menuToggle", "click", () => {
        $("sidebar")?.classList.toggle("open");
    });

    addListener("quickSaleBtn", "click", openSaleForm);
    addListener("addSaleBtn", "click", openSaleForm);
    addListener("addExpenseBtn", "click", openExpenseForm);
    addListener("addCustomerBtn", "click", openCustomerForm);
    addListener("addServiceBtn", "click", openServiceForm);
}

/* =========================================================
   DASHBOARD
   ========================================================= */

function renderDashboard() {
    const completedSales = sales.filter(
        sale => sale.status === "completed"
    );

    const totalRevenue = sum(
        completedSales.map(sale =>
            Number(sale.total_amount) - saleRefundTotal(sale.id)
        )
    );

    const totalExpensesAmount = sum(
        expenses.map(expense => expense.amount)
    );

    const balances = calculateCashBalances({
        payments,
        refunds,
        expenses,
        sales,
        openingBalances
    });

    const netCash = sum(Object.values(balances));

    const outstanding = sum(
        completedSales.map(sale => saleOutstanding(sale))
    );

    const todaySales = sum(
        completedSales
            .filter(sale => dateIsToday(sale.sale_date))
            .map(sale => sale.total_amount)
    );

    const todayExpenses = sum(
        expenses
            .filter(expense => dateIsToday(expense.expense_date))
            .map(expense => expense.amount)
    );

    const totalCustomers = customers.length;

    setText("totalSales", money(totalRevenue));
    setText("totalExpenses", money(totalExpensesAmount));
    setText("netCash", money(netCash));
    setText("outstandingBalance", money(outstanding));
    setText("todaySales", money(todaySales));
    setText("todayExpenses", money(todayExpenses));
    setText("totalCustomers", totalCustomers);
    setText("totalTransactions", sales.length + expenses.length);

    renderRecentSales();
    renderDashboardChart();
}

function renderRecentSales() {
    const table = $("recentSalesTable");

    if (!table) return;

    const records = sales
        .filter(sale => sale.status === "completed")
        .slice(0, 10);

    table.innerHTML = records.length
        ? records.map(sale => `
            <tr>
                <td>${escapeHTML(sale.receipt_number)}</td>
                <td>${escapeHTML(sale.customer_name)}</td>
                <td>${dateText(sale.sale_date)}</td>
                <td>${money(sale.total_amount)}</td>
                <td>
                    <span class="status status-${saleStatus(sale)}">
                        ${saleStatus(sale).replaceAll("_", " ")}
                    </span>
                </td>
            </tr>
        `).join("")
        : `
            <tr>
                <td colspan="5" class="empty-state">
                    No sales recorded yet.
                </td>
            </tr>
        `;
}

function renderDashboardChart() {
    const canvas = $("performanceChart");

    if (!canvas || !window.Chart) return;

    const period = Number($("chartPeriod")?.value || 7);

    const labels = [];
    const revenueData = [];
    const expenseData = [];

    for (let i = period - 1; i >= 0; i--) {
        const date = new Date();
        date.setDate(date.getDate() - i);

        labels.push(
            date.toLocaleDateString("en-GH", {
                day: "numeric",
                month: "short"
            })
        );

        revenueData.push(sum(
            sales
                .filter(sale =>
                    sale.status === "completed" &&
                    new Date(sale.sale_date).toDateString() ===
                    date.toDateString()
                )
                .map(sale =>
                    Number(sale.total_amount) -
                    saleRefundTotal(sale.id)
                )
        ));

        expenseData.push(sum(
            expenses
                .filter(expense =>
                    new Date(expense.expense_date).toDateString() ===
                    date.toDateString()
                )
                .map(expense => expense.amount)
        ));
    }

    if (charts.performance) {
        charts.performance.destroy();
    }

    charts.performance = new Chart(canvas, {
        type: "line",
        data: {
            labels,
            datasets: [
                {
                    label: "Revenue",
                    data: revenueData,
                    borderColor: "#0284C7",
                    tension: 0.3
                },
                {
                    label: "Expenses",
                    data: expenseData,
                    borderColor: "#F59E0B",
                    tension: 0.3
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true
                }
            }
        }
    });
}

/* =========================================================
   SALES
   ========================================================= */

function openSaleForm() {
    if (!services.length) {
        notify("Add at least one service before recording a sale.", true);
        showPage("services");
        return;
    }

    openModal("Record New Sale", `
        <form id="saleForm">

            <div class="form-group">
                <label>Customer Name</label>
                <input id="saleCustomerName" required>
            </div>

            <div class="form-group">
                <label>Customer Phone</label>
                <input id="saleCustomerPhone" type="tel">
            </div>

            <h3>Services</h3>

            <div id="saleItemsContainer"></div>

            <button type="button" id="addSaleItem">
                + Add Service
            </button>

            <div class="form-group">
                <label>Discount (GH₵)</label>
                <input id="saleDiscount" type="number"
                    min="0" step="0.01" value="0">
            </div>

            <div class="form-group">
                <label>Initial Payment (GH₵)</label>
                <input id="salePayment" type="number"
                    min="0" step="0.01" value="0">
            </div>

            <div class="form-group">
                <label>Payment Method</label>
                <select id="salePaymentMethod">
                    ${PAYMENT_METHODS.map(method => `
                        <option value="${method}">
                            ${paymentMethodLabel(method)}
                        </option>
                    `).join("")}
                </select>
            </div>

            <div class="form-group">
                <label>Payment Reference</label>
                <input id="salePaymentReference">
            </div>

            <div class="form-group">
                <label>Notes</label>
                <textarea id="saleNotes"></textarea>
            </div>

            <div class="sale-total-summary">
                <p>Subtotal: <strong id="saleSubtotal">${money(0)}</strong></p>
                <p>Discount: <strong id="saleDiscountDisplay">${money(0)}</strong></p>
                <p>Total: <strong id="saleTotal">${money(0)}</strong></p>
                <p>Balance: <strong id="saleBalance">${money(0)}</strong></p>
            </div>

            <button type="submit" class="btn btn-primary">
                Save Sale
            </button>

        </form>
    `);

    addSaleItemRow();

    addListener("addSaleItem", "click", addSaleItemRow);
    addListener("saleDiscount", "input", calculateSaleTotal);
    addListener("salePayment", "input", calculateSaleTotal);

    addListener("saleForm", "submit", event => {
        safeAction(() => createSale(event));
    });
}

function addSaleItemRow() {
    const container = $("saleItemsContainer");
    if (!container) return;

    const row = document.createElement("div");
    row.className = "sale-item-row";

    row.innerHTML = `
        <div class="form-group">
            <label>Service</label>
            <select class="sale-service">
                ${services.map(service => `
                    <option value="${service.id}">
                        ${escapeHTML(service.service_name)}
                        (${money(service.unit_price)})
                    </option>
                `).join("")}
            </select>
        </div>

        <div class="form-group">
            <label>Quantity</label>
            <input class="sale-quantity"
                type="number" min="0.01"
                step="0.01" value="1">
        </div>

        <button type="button" class="remove-sale-item">
            Remove
        </button>
    `;

    container.appendChild(row);

    row.querySelector(".sale-service")
        .addEventListener("change", calculateSaleTotal);

    row.querySelector(".sale-quantity")
        .addEventListener("input", calculateSaleTotal);

    row.querySelector(".remove-sale-item")
        .addEventListener("click", () => {
            row.remove();
            calculateSaleTotal();
        });

    calculateSaleTotal();
}

function calculateSaleTotal() {
    let subtotal = 0;

    document.querySelectorAll(".sale-item-row").forEach(row => {
        const serviceId = row.querySelector(".sale-service").value;
        const quantity = Number(
            row.querySelector(".sale-quantity").value
        );

        const service = services.find(
            item => item.id === serviceId
        );

        if (service && quantity > 0) {
            subtotal += quantity * Number(service.unit_price);
        }
    });

    const discount = Math.min(
        subtotal,
        Number($("saleDiscount")?.value || 0)
    );

    const total = subtotal - discount;
    const paid = Number($("salePayment")?.value || 0);

    setText("saleSubtotal", money(subtotal));
    setText("saleDiscountDisplay", money(discount));
    setText("saleTotal", money(total));
    setText("saleBalance", money(Math.max(0, total - paid)));
}

async function createSale(event) {
    event.preventDefault();

    const name = $("saleCustomerName").value.trim();
    const phone = $("saleCustomerPhone").value.trim();

    if (!name) {
        throw new Error("Customer name is required.");
    }

    const rows = [
        ...document.querySelectorAll(".sale-item-row")
    ];

    if (!rows.length) {
        throw new Error("Add at least one service.");
    }

    const items = rows.map(row => {
        const serviceId = row.querySelector(".sale-service").value;
        const quantity = Number(
            row.querySelector(".sale-quantity").value
        );

        if (!services.some(service => service.id === serviceId)) {
            throw new Error("Select a valid service.");
        }

        if (!Number.isFinite(quantity) || quantity <= 0) {
            throw new Error("Enter a valid service quantity.");
        }

        return {
            service_id: serviceId,
            quantity
        };
    });

    const subtotal = sum(items.map(item => {
        const service = services.find(
            current => current.id === item.service_id
        );

        return item.quantity * Number(service.unit_price);
    }));

    const discount = amountInput($("saleDiscount").value);
    const payment = amountInput($("salePayment").value);
    const total = subtotal - discount;

    if (discount > subtotal) {
        throw new Error("Discount cannot exceed the subtotal.");
    }

    if (payment > total) {
        throw new Error("Payment cannot exceed the sale total.");
    }

    const method = $("salePaymentMethod").value;

    const { data, error } = await db.rpc("create_sale_atomic", {
        p_customer_name: name,
        p_customer_phone: phone || null,
        p_discount: discount,
        p_items: items,
        p_payment_amount: payment,
        p_payment_method: payment > 0 ? method : null,
        p_payment_reference:
            $("salePaymentReference").value.trim() || null,
        p_notes: $("saleNotes").value.trim() || null
    });

    if (error) throw error;

    closeModal();

    await refreshAll();

    notify("Sale successfully recorded.");

    if (data?.sale_id) {
        await showReceipt(data.sale_id);
    }
}

function renderSales() {
    const table = $("salesTable");
    if (!table) return;

    const query = ($("salesSearch")?.value || "").toLowerCase();
    const dateFilter = $("salesDateFilter")?.value || "";

    const records = sales.filter(sale => {
        const searchText = [
            sale.receipt_number,
            sale.customer_name,
            sale.customer_phone
        ].join(" ").toLowerCase();

        const matchesSearch = searchText.includes(query);

        const matchesDate = !dateFilter ||
            String(sale.sale_date).slice(0, 10) === dateFilter;

        return matchesSearch && matchesDate;
    });

    table.innerHTML = records.length
        ? records.map(sale => `
            <tr>
                <td>${escapeHTML(sale.receipt_number)}</td>
                <td>${escapeHTML(sale.customer_name)}</td>
                <td>${dateText(sale.sale_date)}</td>
                <td>${money(sale.total_amount)}</td>
                <td>${money(salePaymentTotal(sale.id))}</td>
                <td>${money(saleOutstanding(sale))}</td>
                <td>
                    <span class="status status-${saleStatus(sale)}">
                        ${saleStatus(sale).replaceAll("_", " ")}
                    </span>
                </td>
                <td>
                    <button data-receipt="${sale.id}">Receipt</button>

                    ${sale.status === "completed" &&
                      salePaymentTotal(sale.id) > saleRefundTotal(sale.id)
                        ? `<button data-refund="${sale.id}">Refund</button>`
                        : ""}

                    ${sale.status === "completed" &&
                      salePaymentTotal(sale.id) === 0
                        ? `<button data-cancel="${sale.id}">Cancel</button>`
                        : ""}
                </td>
            </tr>
        `).join("")
        : `
            <tr>
                <td colspan="8" class="empty-state">
                    No sales found.
                </td>
            </tr>
        `;
}

/* =========================================================
   EXPENSES
   ========================================================= */

function populateExpenseCategories() {
    const select = $("expenseCategory");
    if (!select) return;

    select.innerHTML = categories.map(category => `
        <option value="${category.id}">
            ${escapeHTML(category.category_name)}
        </option>
    `).join("");
}

function openExpenseForm() {
    openModal("Record Business Expense", `
        <form id="expenseForm">

            <div class="form-group">
                <label>Expense Date</label>
                <input id="expenseDate" type="datetime-local"
                    value="${localDate()}T${new Date().toTimeString().slice(0,5)}"
                    required>
            </div>

            <div class="form-group">
                <label>Expense Category</label>
                <select id="expenseCategory" required></select>
            </div>

            <div class="form-group">
                <label>Description</label>
                <input id="expenseDescription" required>
            </div>

            <div class="form-group">
                <label>Amount (GH₵)</label>
                <input id="expenseAmount" type="number"
                    min="0.01" step="0.01" required>
            </div>

            <div class="form-group">
                <label>Payment Method</label>
                <select id="expensePaymentMethod" required>
                    ${PAYMENT_METHODS.map(method => `
                        <option value="${method}">
                            ${paymentMethodLabel(method)}
                        </option>
                    `).join("")}
                </select>
            </div>

            <div class="form-group">
                <label>Reference Number</label>
                <input id="expenseReference">
            </div>

            <button type="submit" class="btn btn-primary">
                Save Expense
            </button>

        </form>
    `);

    populateExpenseCategories();

    addListener("expenseForm", "submit", event => {
        safeAction(() => createExpense(event));
    });
}

async function createExpense(event) {
    event.preventDefault();

    const category = categories.find(
        item => item.id === $("expenseCategory").value
    );

    if (!category) {
        throw new Error("Select an expense category.");
    }

    const amount = amountInput($("expenseAmount").value);

    if (amount <= 0) {
        throw new Error("Expense must be greater than zero.");
    }

    const expenseDate = new Date($("expenseDate").value);

    if (Number.isNaN(expenseDate.getTime())) {
        throw new Error("Enter a valid expense date.");
    }

    const record = {
        expense_date: expenseDate.toISOString(),
        category_id: category.id,
        category_name: category.category_name,
        description: $("expenseDescription").value.trim(),
        amount,
        payment_method: $("expensePaymentMethod").value,
        reference_number: $("expenseReference").value.trim() || null,
        created_by: currentUser.user.id
    };

    if (currentBranch?.id) {
        record.branch_id = currentBranch.id;
    }

    const { error } = await db
        .from("expenses")
        .insert(record);

    if (error) throw error;

    closeModal();

    await refreshAll();

    notify("Expense successfully recorded.");
}

function renderExpenses() {
    const table = $("expensesTable");
    if (!table) return;

    const query = ($("expenseSearch")?.value || "").toLowerCase();
    const dateFilter = $("expenseDateFilter")?.value || "";

    const records = expenses.filter(expense => {
        const text = [
            expense.category_name,
            expense.description,
            expense.payment_method
        ].join(" ").toLowerCase();

        const matchesSearch = text.includes(query);

        const matchesDate = !dateFilter ||
            String(expense.expense_date).slice(0, 10) === dateFilter;

        return matchesSearch && matchesDate;
    });

    table.innerHTML = records.length
        ? records.map(expense => `
            <tr>
                <td>${dateText(expense.expense_date)}</td>
                <td>${escapeHTML(expense.category_name)}</td>
                <td>${escapeHTML(expense.description)}</td>
                <td>${paymentMethodLabel(expense.payment_method)}</td>
                <td>${money(expense.amount)}</td>
                <td>${escapeHTML(expense.reference_number || "N/A")}</td>
            </tr>
        `).join("")
        : `
            <tr>
                <td colspan="6" class="empty-state">
                    No expenses recorded.
                </td>
            </tr>
        `;
}

/* =========================================================
   CUSTOMERS
   ========================================================= */

function openCustomerForm() {
    openModal("Add Customer", `
        <form id="customerForm">

            <div class="form-group">
                <label>Customer Name</label>
                <input id="customerName" required>
            </div>

            <div class="form-group">
                <label>Phone Number</label>
                <input id="customerPhone" type="tel">
            </div>

            <div class="form-group">
                <label>Email Address</label>
                <input id="customerEmail" type="email">
            </div>

            <button type="submit" class="btn btn-primary">
                Save Customer
            </button>

        </form>
    `);

    addListener("customerForm", "submit", event => {
        safeAction(() => createCustomer(event));
    });
}

async function createCustomer(event) {
    event.preventDefault();

    const name = $("customerName").value.trim();

    if (!name) {
        throw new Error("Customer name is required.");
    }

    const { error } = await db
        .from("customers")
        .insert({
            full_name: name,
            phone: $("customerPhone").value.trim() || null,
            email: $("customerEmail").value.trim() || null
        });

    if (error) throw error;

    closeModal();

    await refreshAll();

    notify("Customer successfully added.");
}

function renderCustomers() {
    const table = $("customersTable");
    if (!table) return;

    const query = ($("customerSearch")?.value || "").toLowerCase();

    const records = customers.filter(customer =>
        [
            customer.full_name,
            customer.phone,
            customer.email
        ].join(" ").toLowerCase().includes(query)
    );

    table.innerHTML = records.length
        ? records.map(customer => `
            <tr>
                <td>${escapeHTML(customer.full_name)}</td>
                <td>${escapeHTML(customer.phone || "N/A")}</td>
                <td>${escapeHTML(customer.email || "N/A")}</td>
                <td>${dateText(customer.created_at)}</td>
                <td>
                    <button data-customer-history="${customer.id}">
                        View Sales
                    </button>
                </td>
            </tr>
        `).join("")
        : `
            <tr>
                <td colspan="5" class="empty-state">
                    No customers found.
                </td>
            </tr>
        `;
}

function showCustomerHistory(customerId) {
    const customer = customers.find(item => item.id === customerId);

    if (!customer) return;

    const records = sales.filter(
        sale => sale.customer_id === customerId
    );

    openModal("Customer Sales History", `
        <h3>${escapeHTML(customer.full_name)}</h3>
        <p>${escapeHTML(customer.phone || "No phone number")}</p>

        <table>
            <thead>
                <tr>
                    <th>Receipt</th>
                    <th>Date</th>
                    <th>Total</th>
                    <th>Balance</th>
                </tr>
            </thead>

            <tbody>
                ${records.map(sale => `
                    <tr>
                        <td>${escapeHTML(sale.receipt_number)}</td>
                        <td>${dateText(sale.sale_date)}</td>
                        <td>${money(sale.total_amount)}</td>
                        <td>${money(saleOutstanding(sale))}</td>
                    </tr>
                `).join("") || `
                    <tr><td colspan="4">No sales found.</td></tr>
                `}
            </tbody>
        </table>
    `);
}

/* =========================================================
   SERVICES
   ========================================================= */

function openServiceForm(serviceId = null) {
    const service = services.find(item => item.id === serviceId);

    openModal(service ? "Edit Service" : "Add Service", `
        <form id="serviceForm">

            <div class="form-group">
                <label>Service Name</label>
                <input id="serviceName"
                    value="${escapeHTML(service?.service_name || "")}"
                    required>
            </div>

            <div class="form-group">
                <label>Selling Price (GH₵)</label>
                <input id="servicePrice" type="number"
                    min="0" step="0.01"
                    value="${service?.unit_price ?? ""}" required>
            </div>

            <div class="form-group">
                <label>Direct Cost (GH₵)</label>
                <input id="serviceCost" type="number"
                    min="0" step="0.01"
                    value="${service?.direct_cost ?? 0}" required>
            </div>

            <button type="submit" class="btn btn-primary">
                Save Service
            </button>

        </form>
    `);

    addListener("serviceForm", "submit", event => {
        safeAction(() => saveService(event, serviceId));
    });
}

async function saveService(event, serviceId = null) {
    event.preventDefault();

    const name = $("serviceName").value.trim();
    const price = amountInput($("servicePrice").value);
    const cost = amountInput($("serviceCost").value);

    if (!name) {
        throw new Error("Service name is required.");
    }

    const record = {
        service_name: name,
        unit_price: price,
        direct_cost: cost
    };

    const result = serviceId
        ? await db.from("services").update(record).eq("id", serviceId)
        : await db.from("services").insert(record);

    if (result.error) throw result.error;

    closeModal();

    await refreshAll();

    notify("Service successfully saved.");
}

function renderServices() {
    const grid = $("servicesGrid");
    if (!grid) return;

    grid.innerHTML = services.length
        ? services.map(service => `
            <div class="content-card">
                <h3>${escapeHTML(service.service_name)}</h3>
                <p>Selling Price: <strong>${money(service.unit_price)}</strong></p>
                <p>Direct Cost: ${money(service.direct_cost)}</p>

                <button data-edit-service="${service.id}">
                    Edit
                </button>

                <button data-disable-service="${service.id}">
                    Deactivate
                </button>
            </div>
        `).join("")
        : `<div class="content-card">No active services.</div>`;
}

async function deactivateService(serviceId) {
    if (!confirm("Deactivate this service?")) return;

    const { error } = await db
        .from("services")
        .update({ active: false })
        .eq("id", serviceId);

    if (error) throw error;

    await refreshAll();

    notify("Service deactivated.");
}

/* =========================================================
   PAYMENTS
   ========================================================= */

function openAdditionalPaymentForm() {
    const outstandingSales = sales.filter(sale =>
        sale.status === "completed" &&
        saleOutstanding(sale) > 0
    );

    if (!outstandingSales.length) {
        notify("There are no outstanding customer balances.");
        return;
    }

    openModal("Record Additional Payment", `
        <form id="additionalPaymentForm">

            <div class="form-group">
                <label>Select Sale</label>
                <select id="paymentSale" required>
                    ${outstandingSales.map(sale => `
                        <option value="${sale.id}">
                            ${escapeHTML(sale.receipt_number)}
                            - ${escapeHTML(sale.customer_name)}
                            - ${money(saleOutstanding(sale))}
                        </option>
                    `).join("")}
                </select>
            </div>

            <div class="form-group">
                <label>Amount Received (GH₵)</label>
                <input id="additionalPaymentAmount"
                    type="number" min="0.01" step="0.01" required>
            </div>

            <div class="form-group">
                <label>Payment Method</label>
                <select id="additionalPaymentMethod">
                    ${PAYMENT_METHODS.map(method => `
                        <option value="${method}">
                            ${paymentMethodLabel(method)}
                        </option>
                    `).join("")}
                </select>
            </div>

            <div class="form-group">
                <label>Transaction Reference</label>
                <input id="additionalPaymentReference">
            </div>

            <button type="submit" class="btn btn-primary">
                Save Payment
            </button>

        </form>
    `);

    addListener("additionalPaymentForm", "submit", event => {
        safeAction(() => recordAdditionalPayment(event));
    });
}

async function recordAdditionalPayment(event) {
    event.preventDefault();

    const saleId = $("paymentSale").value;
    const amount = amountInput($("additionalPaymentAmount").value);

    if (!saleId || amount <= 0) {
        throw new Error("Select a sale and enter a valid amount.");
    }

    const sale = sales.find(item => item.id === saleId);

    if (!sale || amount > saleOutstanding(sale)) {
        throw new Error("Payment exceeds the outstanding balance.");
    }

    const { error } = await db.rpc("add_payment_atomic", {
        p_sale_id: saleId,
        p_amount: amount,
        p_payment_method: $("additionalPaymentMethod").value,
        p_reference:
            $("additionalPaymentReference").value.trim() || null
    });

    if (error) throw error;

    closeModal();

    await refreshAll();

    notify("Payment successfully recorded.");
}

function renderPayments() {
    const table = $("paymentsTable");
    if (!table) return;

    const query = ($("paymentSearch")?.value || "").toLowerCase();

    const records = payments.filter(payment => {
        const sale = sales.find(
            item => item.id === payment.sale_id
        );

        return [
            sale?.receipt_number,
            sale?.customer_name,
            payment.payment_method,
            payment.reference_number
        ].join(" ").toLowerCase().includes(query);
    });

    table.innerHTML = records.length
        ? records.map(payment => {
            const sale = sales.find(
                item => item.id === payment.sale_id
            );

            return `
                <tr>
                    <td>${dateTimeText(payment.payment_date)}</td>
                    <td>${escapeHTML(sale?.receipt_number || "N/A")}</td>
                    <td>${escapeHTML(sale?.customer_name || "N/A")}</td>
                    <td>${paymentMethodLabel(payment.payment_method)}</td>
                    <td>${escapeHTML(payment.reference_number || "N/A")}</td>
                    <td>${money(payment.amount)}</td>
                </tr>
            `;
        }).join("")
        : `
            <tr>
                <td colspan="6" class="empty-state">
                    No payments recorded.
                </td>
            </tr>
        `;
}

/* =========================================================
   REFUNDS AND CANCELLATIONS
   ========================================================= */

async function processRefund(saleId) {
    const sale = sales.find(item => item.id === saleId);

    if (!sale) {
        throw new Error("Sale not found.");
    }

    const refundable =
        salePaymentTotal(saleId) - saleRefundTotal(saleId);

    if (refundable <= 0) {
        throw new Error("There is no refundable payment.");
    }

    const amountText = prompt(
        `Maximum refundable amount: ${money(refundable)}\nEnter refund amount:`
    );

    if (amountText === null) return;

    const amount = amountInput(amountText);

    if (amount <= 0 || amount > refundable) {
        throw new Error("Invalid refund amount.");
    }

    const reason = prompt("Enter the reason for the refund:");

    if (!reason?.trim()) {
        throw new Error("Refund reason is required.");
    }

    const method = prompt(
        "Enter refund method: cash, mtn_momo, telecel_cash or bank_transfer"
    );

    if (!PAYMENT_METHODS.includes(method)) {
        throw new Error("Invalid refund payment method.");
    }

    const { error } = await db.rpc("record_refund_atomic", {
        p_sale_id: saleId,
        p_amount: amount,
        p_refund_method: method,
        p_reason: reason.trim(),
        p_reference: null
    });

    if (error) throw error;

    await refreshAll();

    notify("Refund successfully recorded.");
}

async function cancelSale(saleId) {
    if (!confirm("Cancel this unpaid sale?")) return;

    const { error } = await db.rpc("cancel_sale_atomic", {
        p_sale_id: saleId
    });

    if (error) throw error;

    await refreshAll();

    notify("Sale cancelled.");
}

/* =========================================================
   OPENING BALANCES
   ========================================================= */

function renderOpeningBalances() {
    const amounts = Object.fromEntries(
        openingBalances.map(item => [
            item.payment_method,
            item.opening_amount
        ])
    );

    setValue("openingCash", amounts.cash ?? 0);
    setValue("openingMtn", amounts.mtn_momo ?? 0);
    setValue("openingTelecel", amounts.telecel_cash ?? 0);
    setValue("openingBank", amounts.bank_transfer ?? 0);
}

async function saveOpeningBalances(event) {
    event.preventDefault();

    if (!currentBranch?.id) {
        throw new Error("No active branch is selected.");
    }

    const entries = PAYMENT_METHODS.map(method => {
        const inputIds = {
            cash: "openingCash",
            mtn_momo: "openingMtn",
            telecel_cash: "openingTelecel",
            bank_transfer: "openingBank"
        };

        return {
            branch_id: currentBranch.id,
            payment_method: method,
            opening_amount: amountInput($(inputIds[method]).value)
        };
    });

    const { error } = await db
        .from("account_opening_balances")
        .upsert(entries, {
            onConflict: "branch_id,payment_method"
        });

    if (error) throw error;

    await loadOpeningBalances();

    renderDashboard();

    notify("Opening balances saved.");
}

/* =========================================================
   FINANCIAL REPORTS
   ========================================================= */

function getReportDates() {
    const start = $("reportStartDate")?.value;
    const end = $("reportEndDate")?.value;

    if (!start || !end || start > end) {
        throw new Error("Select a valid reporting period.");
    }

    return {
        start: new Date(start + "T00:00:00"),
        end: new Date(end + "T23:59:59.999")
    };
}

function getReportData() {
    const { start, end } = getReportDates();

    const periodSales = sales.filter(sale =>
        sale.status === "completed" &&
        isWithinRange(sale.sale_date, start, end)
    );

    const ids = new Set(periodSales.map(sale => sale.id));

    const periodItems = saleItems.filter(
        item => ids.has(item.sale_id)
    );

    const periodRefunds = refunds.filter(
        refund => ids.has(refund.sale_id) &&
            isWithinRange(refund.refund_date, start, end)
    );

    const periodExpenses = expenses.filter(expense =>
        isWithinRange(expense.expense_date, start, end)
    );

    const result = calculateProfitAndLoss({
        sales: periodSales,
        saleItems: periodItems,
        expenses: periodExpenses,
        refunds: periodRefunds
    });

    return {
        start,
        end,
        periodSales,
        periodExpenses,
        periodRefunds,
        result
    };
}

function renderReportsSummary() {
    if (!$("reportSales")) return;

    try {
        const { result } = getReportData();

        setText("reportSales", money(result.revenue));
        setText("reportExpenses", money(result.totalExpenses));
        setText("reportProfit", money(result.netProfit));
    } catch {
        // The report dates may not have been entered yet.
    }
}

function generateReport() {
    const reportDetails = $("reportDetails");
    if (!reportDetails) return;

    const {
        start,
        end,
        periodSales,
        periodExpenses,
        periodRefunds,
        result
    } = getReportData();

    setText("reportSales", money(result.revenue));
    setText("reportExpenses", money(result.totalExpenses));
    setText("reportProfit", money(result.netProfit));

    reportDetails.innerHTML = `
        <tr>
            <td>Sales</td>
            <td>${periodSales.length}</td>
            <td>${money(result.grossSales)}</td>
        </tr>
        <tr>
            <td>Refunds</td>
            <td>${periodRefunds.length}</td>
            <td>${money(result.totalRefunds)}</td>
        </tr>
        <tr>
            <td>Expenses</td>
            <td>${periodExpenses.length}</td>
            <td>${money(result.totalExpenses)}</td>
        </tr>
        <tr>
            <td><strong>Net Profit / (Loss)</strong></td>
            <td>-</td>
            <td><strong>${money(result.netProfit)}</strong></td>
        </tr>
    `;

    notify(
        `Report generated for ${dateText(start)} to ${dateText(end)}.`
    );
}

function exportReport() {
    const {
        start,
        end,
        periodSales,
        periodExpenses,
        periodRefunds,
        result
    } = getReportData();

    const rows = [
        ["THEOS LEDGER - FINANCIAL REPORT"],
        ["Start Date", start.toISOString().slice(0, 10)],
        ["End Date", end.toISOString().slice(0, 10)],
        [],
        ["Description", "Amount (GHS)"],
        ["Gross Sales", result.grossSales],
        ["Discounts", result.discounts],
        ["Refunds", result.totalRefunds],
        ["Net Revenue", result.revenue],
        ["Service Direct Costs", result.serviceDirectCosts],
        ["Direct Expenses", result.directExpenses],
        ["Gross Profit", result.grossProfit],
        ["Operating Expenses", result.operatingExpenses],
        ["Net Profit / (Loss)", result.netProfit],
        [],
        ["Number of Sales", periodSales.length],
        ["Number of Expenses", periodExpenses.length],
        ["Number of Refunds", periodRefunds.length]
    ];

    downloadCSV("THEOS-LEDGER-Financial-Report.csv", rows);
}

/* =========================================================
   BUSINESS SETTINGS
   ========================================================= */

function renderSettings() {
    setValue("businessName", settings.business_name || "");
    setValue("businessPhone", settings.phone || "");
    setValue("businessEmail", settings.email || "");
    setValue("businessLocation", settings.address || "");
}

async function saveSettings(event) {
    event.preventDefault();

    const record = {
        business_name: $("businessName").value.trim(),
        phone: $("businessPhone").value.trim(),
        email: $("businessEmail").value.trim(),
        address: $("businessLocation").value.trim()
    };

    if (!record.business_name) {
        throw new Error("Business name is required.");
    }

    const { error } = await db
        .from("business_settings")
        .update(record)
        .eq("id", 1);

    if (error) throw error;

    await loadSettings();
    renderSettings();

    setText("settingsMessage", "Settings saved successfully.");

    notify("Business settings updated.");
}

/* =========================================================
   CSV EXPORT
   ========================================================= */

function downloadCSV(filename, rows) {
    const csv = rows.map(row =>
        row.map(value =>
            `"${String(value ?? "").replaceAll('"', '""')}"`
        ).join(",")
    ).join("\r\n");

    const blob = new Blob(
        ["\uFEFF" + csv],
        { type: "text/csv;charset=utf-8;" }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = filename;

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
}

function exportSales() {
    const rows = [
        [
            "Receipt",
            "Date",
            "Customer",
            "Total",
            "Paid",
            "Outstanding",
            "Status"
        ],
        ...sales.map(sale => [
            sale.receipt_number,
            sale.sale_date,
            sale.customer_name,
            sale.total_amount,
            salePaymentTotal(sale.id),
            saleOutstanding(sale),
            saleStatus(sale)
        ])
    ];

    downloadCSV("THEOS-LEDGER-Sales.csv", rows);
}

/* =========================================================
   EVENT REGISTRATION
   ========================================================= */

function registerEvents() {
    addListener("chartPeriod", "change", renderDashboardChart);

    addListener("salesSearch", "input", renderSales);
    addListener("salesDateFilter", "change", renderSales);

    addListener("expenseSearch", "input", renderExpenses);
    addListener("expenseDateFilter", "change", renderExpenses);

    addListener("customerSearch", "input", renderCustomers);
    addListener("paymentSearch", "input", renderPayments);

    addListener("openingBalanceForm", "submit", event => {
        safeAction(() => saveOpeningBalances(event));
    });

    addListener("settingsForm", "submit", event => {
        safeAction(() => saveSettings(event));
    });

    addListener("generateReportBtn", "click", () => {
        safeAction(async () => generateReport());
    });

    addListener("exportReportBtn", "click", () => {
        safeAction(async () => exportReport());
    });

    document.addEventListener("click", event => {
        const target = event.target.closest("button");

        if (!target) return;

        if (target.dataset.receipt) {
            safeAction(() => showReceipt(target.dataset.receipt));
            return;
        }

        if (target.dataset.refund) {
            safeAction(() => processRefund(target.dataset.refund));
            return;
        }

        if (target.dataset.cancel) {
            safeAction(() => cancelSale(target.dataset.cancel));
            return;
        }

        if (target.dataset.editService) {
            openServiceForm(target.dataset.editService);
            return;
        }

        if (target.dataset.disableService) {
            safeAction(() =>
                deactivateService(target.dataset.disableService)
            );
            return;
        }

        if (target.dataset.customerHistory) {
            showCustomerHistory(target.dataset.customerHistory);
        }
    });

    /*
     * Add a payment action to the existing Payments page.
     */
    const paymentsHeading = $("paymentsPage")
        ?.querySelector(".page-heading");

    if (paymentsHeading && !$("addPaymentBtn")) {
        const button = document.createElement("button");

        button.id = "addPaymentBtn";
        button.className = "btn btn-primary";
        button.textContent = "+ Record Payment";

        paymentsHeading.appendChild(button);

        button.addEventListener("click", openAdditionalPaymentForm);
    }
}

/* =========================================================
   PWA
   ========================================================= */

function registerServiceWorker() {
    if (
        "serviceWorker" in navigator &&
        location.protocol === "https:"
    ) {
        navigator.serviceWorker
            .register("./sw.js")
            .catch(error => {
                console.error("Service worker registration failed:", error);
            });
    }
}

/* =========================================================
   APPLICATION START
   ========================================================= */

initialize().catch(error => {
    console.error("THEOS LEDGER initialization failed:", error);

    notify(
        "Application initialization failed: " + error.message,
        true
    );
});
