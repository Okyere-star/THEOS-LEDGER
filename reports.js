
export function calculateProfitAndLoss({
    sales = [],
    saleItems = [],
    expenses = [],
    refunds = []
}) {
    const completedSales = sales.filter(
        sale => sale.status === "completed"
    );

    const grossSales = completedSales.reduce(
        (sum, sale) => sum + Number(sale.subtotal || 0),
        0
    );

    const discounts = completedSales.reduce(
        (sum, sale) => sum + Number(sale.discount || 0),
        0
    );

    const completedIds = new Set(
        completedSales.map(sale => sale.id)
    );

    const totalRefunds = refunds.reduce(
        (sum, refund) => {
            return completedIds.has(refund.sale_id)
                ? sum + Number(refund.amount || 0)
                : sum;
        },
        0
    );

    const revenue = grossSales - discounts - totalRefunds;

    const serviceDirectCosts = saleItems.reduce(
        (sum, item) => {
            return completedIds.has(item.sale_id)
                ? sum + Number(item.line_cost || 0)
                : sum;
        },
        0
    );

    const directExpenses = expenses
        .filter(expense => expense.expense_type === "direct")
        .reduce(
            (sum, expense) => sum + Number(expense.amount || 0),
            0
        );

    const operatingExpenses = expenses
        .filter(expense => expense.expense_type !== "direct")
        .reduce(
            (sum, expense) => sum + Number(expense.amount || 0),
            0
        );

    const totalExpenses = directExpenses + operatingExpenses;

    const totalDirectCosts =
        serviceDirectCosts + directExpenses;

    const grossProfit = revenue - totalDirectCosts;

    const netProfit = grossProfit - operatingExpenses;

    return {
        grossSales,
        discounts,
        totalRefunds,
        revenue,
        serviceDirectCosts,
        directExpenses,
        totalDirectCosts,
        operatingExpenses,
        totalExpenses,
        grossProfit,
        netProfit
    };
}

export function getDateRange(period) {
    const now = new Date();

    const start = new Date(now);
    const end = new Date(now);

    if (period === "today") {
        start.setHours(0, 0, 0, 0);
        end.setHours(23, 59, 59, 999);
    } else if (period === "week") {
        const day = (start.getDay() + 6) % 7;

        start.setDate(start.getDate() - day);
        start.setHours(0, 0, 0, 0);

        end.setHours(23, 59, 59, 999);
    } else if (period === "month") {
        start.setDate(1);
        start.setHours(0, 0, 0, 0);

        end.setHours(23, 59, 59, 999);
    } else if (period === "year") {
        start.setMonth(0, 1);
        start.setHours(0, 0, 0, 0);

        end.setHours(23, 59, 59, 999);
    } else if (period === "all") {
        return { start: null, end: null };
    }

    return { start, end };
}

export function isWithinRange(date, start, end) {
    const value = new Date(date);

    return (!start || value >= start) &&
           (!end || value <= end);
}

export function calculateCashBalances({
    payments = [],
    refunds = [],
    expenses = [],
    sales = [],
    openingBalances = []
}) {
    const methods = [
        "cash",
        "mtn_momo",
        "telecel_cash",
        "bank_transfer"
    ];

    const balances = Object.fromEntries(
        methods.map(method => [method, 0])
    );

    openingBalances.forEach(item => {
        balances[item.payment_method] =
            Number(item.opening_amount || 0);
    });

    payments.forEach(payment => {
        const sale = sales.find(
            item => item.id === payment.sale_id
        );

        if (sale?.status === "completed") {
            balances[payment.payment_method] +=
                Number(payment.amount);
        }
    });

    refunds.forEach(refund => {
        const sale = sales.find(
            item => item.id === refund.sale_id
        );

        if (sale?.status === "completed") {
            balances[refund.refund_method] -=
                Number(refund.amount);
        }
    });

    expenses.forEach(expense => {
        balances[expense.payment_method] -=
            Number(expense.amount);
    });

    return balances;
}
