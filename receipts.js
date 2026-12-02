
const supabase = window.supabaseClient;

const money = value =>
    new Intl.NumberFormat("en-GH", {
        style: "currency",
        currency: "GHS",
        minimumFractionDigits: 2
    }).format(Number(value || 0));

const dateTime = value =>
    new Date(value).toLocaleString("en-GH", {
        dateStyle: "medium",
        timeStyle: "short"
    });

function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]);
}

export async function showReceipt(saleId) {
    const { data: sale, error } = await supabase
        .from("sales")
        .select(`
            *,
            sale_items (*),
            payments (*),
            refunds (*)
        `)
        .eq("id", saleId)
        .single();

    if (error) throw error;

    const { data: settings, error: settingsError } = await supabase
        .from("business_settings")
        .select("*")
        .eq("id", 1)
        .single();

    if (settingsError) throw settingsError;

    const items = sale.sale_items || [];
    const payments = sale.payments || [];
    const refunds = sale.refunds || [];

    const amountPaid = payments.reduce(
        (sum, payment) => sum + Number(payment.amount), 0
    );

    const refunded = refunds.reduce(
        (sum, refund) => sum + Number(refund.amount), 0
    );

    const balance = Math.max(
        0,
        Number(sale.total_amount) - amountPaid - refunded
    );

    const logo = settings.logo_url
        ? `<img src="${escapeHTML(settings.logo_url)}" alt="THEOS LAUNDRY logo">`
        : "";

    const itemRows = items.map(item => `
        <tr>
            <td>${escapeHTML(item.service_name)}</td>
            <td>${Number(item.quantity)}</td>
            <td>${money(item.unit_price)}</td>
            <td>${money(item.line_total)}</td>
        </tr>
    `).join("");

    const paymentRows = payments.map(payment => `
        <div>
            <span>
                ${escapeHTML(payment.payment_method.replaceAll("_", " ").toUpperCase())}
            </span>
            <span>${money(payment.amount)}</span>
        </div>
    `).join("");

    const html = `
        <div class="receipt">

            <div class="receipt-header">
                ${logo}
                <h2>${escapeHTML(settings.business_name)}</h2>
                <p>${escapeHTML(settings.tagline || "")}</p>
                <p>${escapeHTML(settings.address || "")}</p>
                <p>${escapeHTML(settings.phone || "")}</p>
                <p>${escapeHTML(settings.email || "")}</p>
                <h3>SALES RECEIPT</h3>
            </div>

            <div class="receipt-meta">
                <div><strong>Receipt:</strong> ${escapeHTML(sale.receipt_number)}</div>
                <div><strong>Date:</strong> ${dateTime(sale.sale_date)}</div>
                <div><strong>Customer:</strong> ${escapeHTML(sale.customer_name)}</div>
                <div><strong>Phone:</strong> ${escapeHTML(sale.customer_phone || "N/A")}</div>
            </div>

            <table>
                <thead>
                    <tr>
                        <th>Service</th>
                        <th>Qty</th>
                        <th>Price</th>
                        <th>Total</th>
                    </tr>
                </thead>
                <tbody>
                    ${itemRows}
                </tbody>
            </table>

            <div class="receipt-summary">
                <div>
                    <span>Subtotal</span>
                    <strong>${money(sale.subtotal)}</strong>
                </div>

                <div>
                    <span>Discount</span>
                    <strong>${money(sale.discount)}</strong>
                </div>

                <div>
                    <span>Total</span>
                    <strong>${money(sale.total_amount)}</strong>
                </div>

                <div>
                    <span>Amount Paid</span>
                    <strong>${money(amountPaid)}</strong>
                </div>

                <div>
                    <span>Refunded</span>
                    <strong>${money(refunded)}</strong>
                </div>

                <div>
                    <span>Outstanding</span>
                    <strong>${money(balance)}</strong>
                </div>
            </div>

            <div class="receipt-footer">
                <h3>Payment History</h3>
                ${paymentRows || "<p>No payments recorded.</p>"}
                <p>${escapeHTML(settings.receipt_footer || "Thank you for choosing THEOS LAUNDRY!")}</p>
                <strong>We appreciate your business!</strong>
            </div>

        </div>
    `;

    document.getElementById("receiptContent").innerHTML = html;
    document.getElementById("receiptModal").classList.remove("hidden");
}

export function printReceipt() {
    const receipt = document.getElementById("receiptContent");

    if (!receipt || !receipt.innerHTML.trim()) {
        throw new Error("No receipt is available to print.");
    }

    const printWindow = window.open("", "_blank", "width=800,height=900");

    if (!printWindow) {
        throw new Error("Allow pop-ups to print or save the receipt.");
    }

    const styles = `
        body {
            font-family: Arial, sans-serif;
            padding: 20px;
            color: #111827;
        }
        .receipt {
            max-width: 650px;
            margin: auto;
        }
        .receipt-header {
            text-align: center;
            border-bottom: 2px dashed #ccc;
            padding-bottom: 15px;
        }
        .receipt-header img {
            max-width: 140px;
            max-height: 75px;
        }
        .receipt-meta {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 8px;
            margin: 15px 0;
            font-size: 12px;
        }
        table {
            width: 100%;
            border-collapse: collapse;
            font-size: 12px;
        }
        th, td {
            padding: 9px 5px;
            border-bottom: 1px solid #ddd;
            text-align: left;
        }
        .receipt-summary {
            width: 75%;
            margin: 15px 0 15px auto;
        }
        .receipt-summary div {
            display: flex;
            justify-content: space-between;
            padding: 5px 0;
        }
        .receipt-footer {
            text-align: center;
            border-top: 1px dashed #ccc;
            padding-top: 15px;
        }
        @media print {
            body { padding: 0; }
        }
    `;

    printWindow.document.write(`
        <!DOCTYPE html>
        <html>
        <head>
            <title>THEOS LAUNDRY Receipt</title>
            <style>${styles}</style>
        </head>
        <body>
            ${receipt.innerHTML}
            <script>
                window.onload = () => {
                    window.print();
                };
            <\/script>
        </body>
        </html>
    `);

    printWindow.document.close();
}
