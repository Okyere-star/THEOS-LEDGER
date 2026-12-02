
-- ============================================================
-- THEOS LEDGER
-- THEOS LAUNDRY ACCOUNTING AND BUSINESS MANAGEMENT SYSTEM
-- Database: Supabase PostgreSQL
-- Currency: Ghana Cedi (GHS)
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================
-- 1. PROFILES AND ACCESS CONTROL
-- ============================================================

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL DEFAULT 'Administrator',
    role TEXT NOT NULL DEFAULT 'staff'
        CHECK (role IN ('admin', 'staff')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name, role)
    VALUES (
        NEW.id,
        COALESCE(
            NEW.raw_user_meta_data ->> 'full_name',
            'Administrator'
        ),
        'staff'
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles
        WHERE id = (SELECT auth.uid())
        AND role = 'admin'
    );
$$;

-- ============================================================
-- 2. CUSTOMERS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    address TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_name
ON public.customers (LOWER(full_name));

CREATE INDEX IF NOT EXISTS idx_customers_phone
ON public.customers (phone);

-- ============================================================
-- 3. LAUNDRY SERVICES
-- ============================================================

CREATE TABLE IF NOT EXISTS public.services (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    service_name TEXT NOT NULL,
    description TEXT,
    unit_price NUMERIC(14,2) NOT NULL DEFAULT 0
        CHECK (unit_price >= 0),
    direct_cost NUMERIC(14,2) NOT NULL DEFAULT 0
        CHECK (direct_cost >= 0),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_services_unique_name
ON public.services (LOWER(service_name));

-- ============================================================
-- 4. SALES
-- ============================================================

CREATE TABLE IF NOT EXISTS public.sales (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    receipt_number TEXT NOT NULL UNIQUE,

    customer_id UUID
        REFERENCES public.customers(id)
        ON DELETE SET NULL,

    customer_name TEXT NOT NULL,
    customer_phone TEXT,

    sale_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    subtotal NUMERIC(14,2) NOT NULL DEFAULT 0
        CHECK (subtotal >= 0),

    discount NUMERIC(14,2) NOT NULL DEFAULT 0
        CHECK (discount >= 0),

    total_amount NUMERIC(14,2) NOT NULL DEFAULT 0
        CHECK (total_amount >= 0),

    status TEXT NOT NULL DEFAULT 'completed'
        CHECK (status IN ('completed', 'cancelled')),

    notes TEXT,

    created_by UUID REFERENCES auth.users(id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (discount <= subtotal),
    CHECK (total_amount = subtotal - discount)
);

CREATE INDEX IF NOT EXISTS idx_sales_date
ON public.sales (sale_date DESC);

CREATE INDEX IF NOT EXISTS idx_sales_customer
ON public.sales (customer_id);

CREATE INDEX IF NOT EXISTS idx_sales_status
ON public.sales (status);

-- ============================================================
-- 5. SALE ITEMS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.sale_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    sale_id UUID NOT NULL
        REFERENCES public.sales(id)
        ON DELETE CASCADE,

    service_id UUID
        REFERENCES public.services(id)
        ON DELETE SET NULL,

    service_name TEXT NOT NULL,

    quantity NUMERIC(12,2) NOT NULL
        CHECK (quantity > 0),

    unit_price NUMERIC(14,2) NOT NULL
        CHECK (unit_price >= 0),

    unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0
        CHECK (unit_cost >= 0),

    line_total NUMERIC(14,2)
        GENERATED ALWAYS AS (quantity * unit_price) STORED,

    line_cost NUMERIC(14,2)
        GENERATED ALWAYS AS (quantity * unit_cost) STORED,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale
ON public.sale_items (sale_id);

-- ============================================================
-- 6. PAYMENTS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    sale_id UUID NOT NULL
        REFERENCES public.sales(id),

    amount NUMERIC(14,2) NOT NULL
        CHECK (amount > 0),

    payment_method TEXT NOT NULL
        CHECK (
            payment_method IN (
                'cash',
                'mtn_momo',
                'telecel_cash',
                'bank_transfer'
            )
        ),

    reference_number TEXT,

    payment_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    notes TEXT,

    created_by UUID REFERENCES auth.users(id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_sale
ON public.payments (sale_id);

CREATE INDEX IF NOT EXISTS idx_payments_date
ON public.payments (payment_date DESC);

CREATE INDEX IF NOT EXISTS idx_payments_method
ON public.payments (payment_method);

-- ============================================================
-- 7. EXPENSE CATEGORIES
-- ============================================================

CREATE TABLE IF NOT EXISTS public.expense_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    category_name TEXT NOT NULL UNIQUE,

    active BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.expense_categories (category_name)
VALUES
    ('Detergents and Washing Materials'),
    ('Electricity'),
    ('Water'),
    ('Transportation and Delivery'),
    ('Staff Salaries'),
    ('Equipment Repairs'),
    ('Rent'),
    ('Packaging Materials'),
    ('Marketing and Advertising'),
    ('Internet and Communication'),
    ('Other Expenses')
ON CONFLICT (category_name) DO NOTHING;

-- ============================================================
-- 8. EXPENSES
-- ============================================================

CREATE TABLE IF NOT EXISTS public.expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    expense_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    category_id UUID
        REFERENCES public.expense_categories(id)
        ON DELETE SET NULL,

    category_name TEXT NOT NULL,

    description TEXT NOT NULL,

    amount NUMERIC(14,2) NOT NULL
        CHECK (amount > 0),

    payment_method TEXT NOT NULL
        CHECK (
            payment_method IN (
                'cash',
                'mtn_momo',
                'telecel_cash',
                'bank_transfer'
            )
        ),

    reference_number TEXT,

    created_by UUID REFERENCES auth.users(id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_expenses_date
ON public.expenses (expense_date DESC);

CREATE INDEX IF NOT EXISTS idx_expenses_category
ON public.expenses (category_id);

-- ============================================================
-- 9. REFUNDS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.refunds (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    sale_id UUID NOT NULL
        REFERENCES public.sales(id),

    amount NUMERIC(14,2) NOT NULL
        CHECK (amount > 0),

    refund_method TEXT NOT NULL
        CHECK (
            refund_method IN (
                'cash',
                'mtn_momo',
                'telecel_cash',
                'bank_transfer'
            )
        ),

    refund_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    reason TEXT NOT NULL,

    reference_number TEXT,

    created_by UUID REFERENCES auth.users(id),

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refunds_sale
ON public.refunds (sale_id);

CREATE INDEX IF NOT EXISTS idx_refunds_date
ON public.refunds (refund_date DESC);

-- ============================================================
-- 10. BUSINESS SETTINGS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.business_settings (
    id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),

    business_name TEXT NOT NULL DEFAULT 'THEOS LAUNDRY',

    tagline TEXT DEFAULT 'Know Your Numbers. Grow Your Business.',

    phone TEXT,
    email TEXT,
    address TEXT,

    logo_url TEXT,

    receipt_footer TEXT DEFAULT 'Thank you for choosing THEOS LAUNDRY!',

    currency TEXT NOT NULL DEFAULT 'GHS',

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.business_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- ============================================================
-- 11. UPDATED AT FUNCTION
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_updated_at ON public.profiles;

CREATE TRIGGER profiles_updated_at
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS customers_updated_at ON public.customers;

CREATE TRIGGER customers_updated_at
BEFORE UPDATE ON public.customers
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS services_updated_at ON public.services;

CREATE TRIGGER services_updated_at
BEFORE UPDATE ON public.services
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS sales_updated_at ON public.sales;

CREATE TRIGGER sales_updated_at
BEFORE UPDATE ON public.sales
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS settings_updated_at ON public.business_settings;

CREATE TRIGGER settings_updated_at
BEFORE UPDATE ON public.business_settings
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ============================================================
-- 12. ACCOUNTING VIEWS
-- ============================================================

-- Customer payments received, excluding cancelled sales.

CREATE OR REPLACE VIEW public.v_sale_payments
WITH (security_invoker = true)
AS
SELECT
    s.id AS sale_id,
    COALESCE(SUM(p.amount), 0)::NUMERIC(14,2) AS amount_paid
FROM public.sales s
LEFT JOIN public.payments p ON p.sale_id = s.id
WHERE s.status = 'completed'
GROUP BY s.id;

-- Customer refunds.

CREATE OR REPLACE VIEW public.v_sale_refunds
WITH (security_invoker = true)
AS
SELECT
    sale_id,
    COALESCE(SUM(amount), 0)::NUMERIC(14,2) AS amount_refunded
FROM public.refunds
GROUP BY sale_id;

-- Sales summary with receivables.
-- Outstanding balances must not be reduced by refunds
-- of money that was already received.

CREATE OR REPLACE VIEW public.v_sales_summary
WITH (security_invoker = true)
AS
SELECT
    s.id,
    s.receipt_number,
    s.customer_id,
    s.customer_name,
    s.customer_phone,
    s.sale_date,
    s.subtotal,
    s.discount,
    s.total_amount,
    s.status,

    COALESCE(p.amount_paid, 0)::NUMERIC(14,2) AS amount_paid,

    COALESCE(r.amount_refunded, 0)::NUMERIC(14,2)
        AS amount_refunded,

    (
        s.total_amount - COALESCE(r.amount_refunded, 0)
    )::NUMERIC(14,2) AS net_sale_amount,

    GREATEST(
        0,
        s.total_amount - COALESCE(p.amount_paid, 0)
    )::NUMERIC(14,2) AS outstanding_balance,

    CASE
        WHEN s.status = 'cancelled' THEN 'cancelled'
        WHEN COALESCE(p.amount_paid, 0) >= s.total_amount
            THEN 'paid'
        WHEN COALESCE(p.amount_paid, 0) > 0
            THEN 'partially_paid'
        ELSE 'unpaid'
    END AS payment_status

FROM public.sales s

LEFT JOIN public.v_sale_payments p
ON p.sale_id = s.id

LEFT JOIN public.v_sale_refunds r
ON r.sale_id = s.id;
-- Cashbook: actual cash inflows and outflows.
-- Unpaid sales never appear here.

CREATE OR REPLACE VIEW public.v_cashbook
WITH (security_invoker = true)
AS

SELECT
    p.payment_date AS transaction_date,
    'payment'::TEXT AS transaction_type,
    p.payment_method,
    p.amount AS inflow,
    0::NUMERIC(14,2) AS outflow,
    s.receipt_number AS reference,
    s.customer_name AS description
FROM public.payments p
JOIN public.sales s ON s.id = p.sale_id
WHERE s.status = 'completed'

UNION ALL

SELECT
    r.refund_date,
    'refund'::TEXT,
    r.refund_method,
    0::NUMERIC(14,2),
    r.amount,
    s.receipt_number,
    r.reason
FROM public.refunds r
JOIN public.sales s ON s.id = r.sale_id
WHERE s.status = 'completed'

UNION ALL

SELECT
    e.expense_date,
    'expense'::TEXT,
    e.payment_method,
    0::NUMERIC(14,2),
    e.amount,
    e.reference_number,
    e.description
FROM public.expenses e;

-- Direct costs per sale.

CREATE OR REPLACE VIEW public.v_sale_costs
WITH (security_invoker = true)
AS
SELECT
    si.sale_id,
    COALESCE(SUM(si.line_cost), 0)::NUMERIC(14,2)
        AS direct_cost
FROM public.sale_items si
JOIN public.sales s ON s.id = si.sale_id
WHERE s.status = 'completed'
GROUP BY si.sale_id;

-- ============================================================
-- 13. ROW LEVEL SECURITY
-- ============================================================

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_settings ENABLE ROW LEVEL SECURITY;

-- Remove existing policies to allow safe re-running.

DO $$
DECLARE
    t TEXT;
    p RECORD;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'profiles',
        'customers',
        'services',
        'sales',
        'sale_items',
        'payments',
        'expense_categories',
        'expenses',
        'refunds',
        'business_settings'
    ]
    LOOP
        FOR p IN
            SELECT policyname
            FROM pg_policies
            WHERE schemaname = 'public'
            AND tablename = t
        LOOP
            EXECUTE format(
                'DROP POLICY IF EXISTS %I ON public.%I',
                p.policyname,
                t
            );
        END LOOP;
    END LOOP;
END;
$$;

-- Profiles: administrators can manage profiles.
-- A user can read their own profile.

CREATE POLICY profiles_select
ON public.profiles
FOR SELECT
TO authenticated
USING (
    id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
);

CREATE POLICY profiles_admin_manage
ON public.profiles
FOR ALL
TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

-- All other financial/business records are administrator-only.

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'customers',
        'services',
        'sales',
        'sale_items',
        'payments',
        'expense_categories',
        'expenses',
        'refunds',
        'business_settings'
    ]
    LOOP
        EXECUTE format(
            'CREATE POLICY admin_only ON public.%I
             FOR ALL TO authenticated
             USING ((SELECT public.is_admin()))
             WITH CHECK ((SELECT public.is_admin()))',
            t
        );
    END LOOP;
END;
$$;

-- ============================================================
-- 14. GRANTS
-- ============================================================

GRANT USAGE ON SCHEMA public TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
ON ALL TABLES IN SCHEMA public
TO authenticated;

GRANT EXECUTE ON FUNCTION public.is_admin()
TO authenticated;

-- ============================================================
-- 15. SEED INITIAL LAUNDRY SERVICES
-- ============================================================

INSERT INTO public.services (
    service_name,
    unit_price,
    direct_cost,
    active
)
VALUES
    ('Shirt / T-Shirt', 4.00, 0.00, TRUE),
    ('Trousers / Jeans', 6.00, 0.00, TRUE),
    ('Towel', 6.00, 0.00, TRUE),
    ('Ironing - Shirt', 5.00, 0.00, TRUE),
    ('Ironing - Trousers', 3.00, 0.00, TRUE),
    ('Bedsheet', 15.00, 0.00, TRUE),
    ('Duvet', 20.00, 0.00, TRUE),
    ('Shoes', 15.00, 0.00, TRUE)
ON CONFLICT DO NOTHING;

-- ============================================================
-- END OF THEOS LEDGER INITIAL DATABASE SCHEMA
-- ============================================================


-- ============================================================
-- THEOS LEDGER - ATOMIC ACCOUNTING OPERATIONS
-- ============================================================

-- Round each service line to two decimal places.


-- Round each service line to two decimal places.

-- Temporarily remove the dependent view.
DROP VIEW IF EXISTS public.v_sale_costs;

-- Recreate the generated columns with rounding.
ALTER TABLE public.sale_items
DROP COLUMN IF EXISTS line_total;

ALTER TABLE public.sale_items
DROP COLUMN IF EXISTS line_cost;

ALTER TABLE public.sale_items
ADD COLUMN line_total NUMERIC(14,2)
GENERATED ALWAYS AS (ROUND(quantity * unit_price, 2)) STORED;

ALTER TABLE public.sale_items
ADD COLUMN line_cost NUMERIC(14,2)
GENERATED ALWAYS AS (ROUND(quantity * unit_cost, 2)) STORED;

-- Restore the accounting view.
CREATE VIEW public.v_sale_costs
WITH (security_invoker = true)
AS
SELECT
    si.sale_id,
    COALESCE(SUM(si.line_cost), 0)::NUMERIC(14,2)
        AS direct_cost
FROM public.sale_items si
JOIN public.sales s ON s.id = si.sale_id
WHERE s.status = 'completed'
GROUP BY si.sale_id;

-- ============================================================
-- 1. CREATE SALE AND INITIAL PAYMENT ATOMICALLY
-- ============================================================

CREATE OR REPLACE FUNCTION public.create_sale_atomic(
    p_customer_name TEXT,
    p_customer_phone TEXT,
    p_discount NUMERIC,
    p_items JSONB,
    p_payment_amount NUMERIC,
    p_payment_method TEXT,
    p_payment_reference TEXT,
    p_notes TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_customer_id UUID;
    v_sale_id UUID;
    v_receipt TEXT;
    v_subtotal NUMERIC(14,2) := 0;
    v_total NUMERIC(14,2);
    v_discount NUMERIC(14,2);
    v_quantity NUMERIC(12,2);
    v_service_id UUID;
    v_service_name TEXT;
    v_price NUMERIC(14,2);
    v_cost NUMERIC(14,2);
    v_item JSONB;
    v_count INTEGER := 0;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Administrator access required';
    END IF;

    IF NULLIF(TRIM(p_customer_name), '') IS NULL THEN
        RAISE EXCEPTION 'Customer name is required';
    END IF;

    IF p_items IS NULL
       OR jsonb_typeof(p_items) <> 'array'
       OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'At least one service is required';
    END IF;

    IF p_discount IS NULL OR p_discount < 0 THEN
        RAISE EXCEPTION 'Invalid discount';
    END IF;

    IF p_payment_amount IS NULL OR p_payment_amount < 0 THEN
        RAISE EXCEPTION 'Invalid payment amount';
    END IF;

    -- Match an existing customer by phone number.
    IF NULLIF(TRIM(p_customer_phone), '') IS NOT NULL THEN
        SELECT id
        INTO v_customer_id
        FROM public.customers
        WHERE phone = TRIM(p_customer_phone)
        LIMIT 1;
    END IF;

    IF v_customer_id IS NULL THEN
        INSERT INTO public.customers (
            full_name,
            phone
        )
        VALUES (
            TRIM(p_customer_name),
            NULLIF(TRIM(p_customer_phone), '')
        )
        RETURNING id INTO v_customer_id;
    ELSE
        UPDATE public.customers
        SET full_name = TRIM(p_customer_name)
        WHERE id = v_customer_id;
    END IF;

    -- Generate a unique receipt number.
    v_receipt :=
        'THEOS-' ||
        TO_CHAR(NOW(), 'YYYYMMDD') ||
        '-' ||
        UPPER(SUBSTRING(
            REPLACE(gen_random_uuid()::TEXT, '-', '')
            FROM 1 FOR 6
        ));

    -- Insert initial sale record.
    INSERT INTO public.sales (
        receipt_number,
        customer_id,
        customer_name,
        customer_phone,
        subtotal,
        discount,
        total_amount,
        status,
        notes,
        created_by
    )
    VALUES (
        v_receipt,
        v_customer_id,
        TRIM(p_customer_name),
        NULLIF(TRIM(p_customer_phone), ''),
        0,
        0,
        0,
        'completed',
        p_notes,
        (SELECT auth.uid())
    )
    RETURNING id INTO v_sale_id;

    -- Process each service using the database's current price.
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
    LOOP
        v_service_id := (v_item ->> 'service_id')::UUID;
        v_quantity := (v_item ->> 'quantity')::NUMERIC;

        IF v_quantity IS NULL OR v_quantity <= 0 THEN
            RAISE EXCEPTION 'Invalid service quantity';
        END IF;

        SELECT service_name, unit_price, direct_cost
        INTO v_service_name, v_price, v_cost
        FROM public.services
        WHERE id = v_service_id
          AND active = TRUE
        FOR SHARE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Invalid or inactive laundry service';
        END IF;

        INSERT INTO public.sale_items (
            sale_id,
            service_id,
            service_name,
            quantity,
            unit_price,
            unit_cost
        )
        VALUES (
            v_sale_id,
            v_service_id,
            v_service_name,
            v_quantity,
            v_price,
            v_cost
        );

        v_subtotal := v_subtotal +
            ROUND(v_quantity * v_price, 2);

        v_count := v_count + 1;
    END LOOP;

    IF v_count = 0 THEN
        RAISE EXCEPTION 'No valid services were supplied';
    END IF;

    v_subtotal := ROUND(v_subtotal, 2);
    v_discount := ROUND(p_discount, 2);

    IF v_discount > v_subtotal THEN
        RAISE EXCEPTION 'Discount cannot exceed subtotal';
    END IF;

    v_total := v_subtotal - v_discount;

    IF p_payment_amount > v_total THEN
        RAISE EXCEPTION 'Payment cannot exceed sale total';
    END IF;

    UPDATE public.sales
    SET subtotal = v_subtotal,
        discount = v_discount,
        total_amount = v_total
    WHERE id = v_sale_id;

    -- Record initial payment only when money was received.
    IF p_payment_amount > 0 THEN

        IF p_payment_method NOT IN (
            'cash',
            'mtn_momo',
            'telecel_cash',
            'bank_transfer'
        ) THEN
            RAISE EXCEPTION 'Invalid payment method';
        END IF;

        INSERT INTO public.payments (
            sale_id,
            amount,
            payment_method,
            reference_number,
            created_by
        )
        VALUES (
            v_sale_id,
            p_payment_amount,
            p_payment_method,
            p_payment_reference,
            (SELECT auth.uid())
        );

    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'sale_id', v_sale_id,
        'receipt_number', v_receipt,
        'subtotal', v_subtotal,
        'discount', v_discount,
        'total', v_total,
        'payment', p_payment_amount,
        'balance', v_total - p_payment_amount
    );
END;
$$;

-- ============================================================
-- 2. ADD PAYMENT TO AN EXISTING SALE
-- ============================================================

CREATE OR REPLACE FUNCTION public.add_payment_atomic(
    p_sale_id UUID,
    p_amount NUMERIC,
    p_payment_method TEXT,
    p_reference TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_sale public.sales%ROWTYPE;
    v_paid NUMERIC(14,2);
    v_refunded NUMERIC(14,2);
    v_balance NUMERIC(14,2);
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Administrator access required';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Payment must be greater than zero';
    END IF;

    IF p_payment_method NOT IN (
        'cash',
        'mtn_momo',
        'telecel_cash',
        'bank_transfer'
    ) THEN
        RAISE EXCEPTION 'Invalid payment method';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND OR v_sale.status <> 'completed' THEN
        RAISE EXCEPTION 'Sale not found or cancelled';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_paid
    FROM public.payments
    WHERE sale_id = p_sale_id;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_refunded
    FROM public.refunds
    WHERE sale_id = p_sale_id;

    v_balance := v_sale.total_amount - v_paid;

    IF p_amount > v_balance THEN
        RAISE EXCEPTION 'Payment exceeds outstanding balance';
    END IF;

    INSERT INTO public.payments (
        sale_id,
        amount,
        payment_method,
        reference_number,
        created_by
    )
    VALUES (
        p_sale_id,
        p_amount,
        p_payment_method,
        p_reference,
        (SELECT auth.uid())
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'amount_paid', v_paid + p_amount,
        'outstanding', v_balance - p_amount
    );
END;
$$;

-- ============================================================
-- 3. RECORD A REFUND SAFELY
-- ============================================================

CREATE OR REPLACE FUNCTION public.record_refund_atomic(
    p_sale_id UUID,
    p_amount NUMERIC,
    p_refund_method TEXT,
    p_reason TEXT,
    p_reference TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_sale public.sales%ROWTYPE;
    v_paid NUMERIC(14,2);
    v_refunded NUMERIC(14,2);
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Administrator access required';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Refund must be greater than zero';
    END IF;

    IF p_refund_method NOT IN (
        'cash',
        'mtn_momo',
        'telecel_cash',
        'bank_transfer'
    ) THEN
        RAISE EXCEPTION 'Invalid refund method';
    END IF;

    IF NULLIF(TRIM(p_reason), '') IS NULL THEN
        RAISE EXCEPTION 'Refund reason is required';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND OR v_sale.status <> 'completed' THEN
        RAISE EXCEPTION 'Invalid sale';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_paid
    FROM public.payments
    WHERE sale_id = p_sale_id;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_refunded
    FROM public.refunds
    WHERE sale_id = p_sale_id;

    IF p_amount > v_paid - v_refunded THEN
        RAISE EXCEPTION 'Refund exceeds net payments received';
    END IF;

    INSERT INTO public.refunds (
        sale_id,
        amount,
        refund_method,
        reason,
        reference_number,
        created_by
    )
    VALUES (
        p_sale_id,
        p_amount,
        p_refund_method,
        TRIM(p_reason),
        p_reference,
        (SELECT auth.uid())
    );

    RETURN jsonb_build_object(
        'success', TRUE,
        'refunded', v_refunded + p_amount
    );
END;
$$;

-- ============================================================
-- 4. CANCEL AN UNPAID SALE
-- ============================================================

CREATE OR REPLACE FUNCTION public.cancel_sale_atomic(
    p_sale_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_sale public.sales%ROWTYPE;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Administrator access required';
    END IF;

    SELECT *
    INTO v_sale
    FROM public.sales
    WHERE id = p_sale_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Sale not found';
    END IF;

    IF v_sale.status = 'cancelled' THEN
        RAISE EXCEPTION 'Sale is already cancelled';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM public.payments
        WHERE sale_id = p_sale_id
    ) OR EXISTS (
        SELECT 1
        FROM public.refunds
        WHERE sale_id = p_sale_id
    ) THEN
        RAISE EXCEPTION
            'A sale with payment history cannot be cancelled. Record appropriate refunds instead.';
    END IF;

    UPDATE public.sales
    SET status = 'cancelled'
    WHERE id = p_sale_id;

    RETURN jsonb_build_object('success', TRUE);
END;
$$;

-- ============================================================
-- 5. SECURE FUNCTION PERMISSIONS
-- ============================================================

REVOKE ALL ON FUNCTION public.create_sale_atomic(
    TEXT, TEXT, NUMERIC, JSONB, NUMERIC, TEXT, TEXT, TEXT
) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.add_payment_atomic(
    UUID, NUMERIC, TEXT, TEXT
) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.record_refund_atomic(
    UUID, NUMERIC, TEXT, TEXT, TEXT
) FROM PUBLIC;

REVOKE ALL ON FUNCTION public.cancel_sale_atomic(UUID)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_sale_atomic(
    TEXT, TEXT, NUMERIC, JSONB, NUMERIC, TEXT, TEXT, TEXT
) TO authenticated;

GRANT EXECUTE ON FUNCTION public.add_payment_atomic(
    UUID, NUMERIC, TEXT, TEXT
) TO authenticated;

GRANT EXECUTE ON FUNCTION public.record_refund_atomic(
    UUID, NUMERIC, TEXT, TEXT, TEXT
) TO authenticated;

GRANT EXECUTE ON FUNCTION public.cancel_sale_atomic(UUID)
TO authenticated;

-- ============================================================
-- 6. BUSINESS LOGO STORAGE
-- ============================================================

INSERT INTO storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
VALUES (
    'business-assets',
    'business-assets',
    TRUE,
    2097152,
    ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = TRUE,
    file_size_limit = 2097152,
    allowed_mime_types = ARRAY[
        'image/png',
        'image/jpeg',
        'image/webp'
    ];

DROP POLICY IF EXISTS "Admin upload business assets"
ON storage.objects;

CREATE POLICY "Admin upload business assets"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
    bucket_id = 'business-assets'
    AND (SELECT public.is_admin())
);

DROP POLICY IF EXISTS "Admin update business assets"
ON storage.objects;

CREATE POLICY "Admin update business assets"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
    bucket_id = 'business-assets'
    AND (SELECT public.is_admin())
)
WITH CHECK (
    bucket_id = 'business-assets'
    AND (SELECT public.is_admin())
);

DROP POLICY IF EXISTS "Admin delete business assets"
ON storage.objects;

CREATE POLICY "Admin delete business assets"
ON storage.objects
FOR DELETE
TO authenticated
USING (
    bucket_id = 'business-assets'
    AND (SELECT public.is_admin())
);

DROP POLICY IF EXISTS "Public read business assets"
ON storage.objects;

CREATE POLICY "Public read business assets"
ON storage.objects
FOR SELECT
TO public
USING (bucket_id = 'business-assets');

-- ============================================================
-- END OF ACCOUNTING TRANSACTION EXTENSIONS
-- ============================================================

CREATE TABLE IF NOT EXISTS public.account_opening_balances (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    payment_method TEXT NOT NULL UNIQUE
        CHECK (
            payment_method IN (
                'cash',
                'mtn_momo',
                'telecel_cash',
                'bank_transfer'
            )
        ),

    opening_amount NUMERIC(14,2) NOT NULL DEFAULT 0,

    effective_date DATE NOT NULL DEFAULT CURRENT_DATE,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CHECK (opening_amount >= 0)
);

ALTER TABLE public.account_opening_balances
ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_only
ON public.account_opening_balances;

CREATE POLICY admin_only
ON public.account_opening_balances
FOR ALL TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));

GRANT SELECT, INSERT, UPDATE, DELETE
ON public.account_opening_balances
TO authenticated;