
-- ============================================================
-- THEOS LEDGER
-- PHASE 1 DATABASE MIGRATION
-- Branches, tax configuration and opening balances
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. BRANCHES
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.branches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_code TEXT NOT NULL UNIQUE,
    branch_name TEXT NOT NULL,
    address TEXT,
    phone TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create a default branch for existing records.
INSERT INTO public.branches (
    branch_code,
    branch_name
)
VALUES (
    'MAIN',
    'Main Branch'
)
ON CONFLICT (branch_code) DO NOTHING;


-- ------------------------------------------------------------
-- 2. ADD BRANCH TO SALES
-- ------------------------------------------------------------

ALTER TABLE public.sales
ADD COLUMN IF NOT EXISTS branch_id UUID;

UPDATE public.sales
SET branch_id = (
    SELECT id
    FROM public.branches
    WHERE branch_code = 'MAIN'
)
WHERE branch_id IS NULL;


-- ------------------------------------------------------------
-- 3. ADD BRANCH TO EXPENSES
-- ------------------------------------------------------------

ALTER TABLE public.expenses
ADD COLUMN IF NOT EXISTS branch_id UUID;

UPDATE public.expenses
SET branch_id = (
    SELECT id
    FROM public.branches
    WHERE branch_code = 'MAIN'
)
WHERE branch_id IS NULL;


-- ------------------------------------------------------------
-- 4. SET DEFAULT BRANCH AND ENFORCE RELATIONSHIPS
-- ------------------------------------------------------------

DO $$
DECLARE
    v_main_branch UUID;
BEGIN
    SELECT id
    INTO v_main_branch
    FROM public.branches
    WHERE branch_code = 'MAIN';

    IF v_main_branch IS NULL THEN
        RAISE EXCEPTION 'Main Branch could not be found';
    END IF;

    EXECUTE format(
        'ALTER TABLE public.sales ALTER COLUMN branch_id SET DEFAULT %L',
        v_main_branch
    );

    EXECUTE format(
        'ALTER TABLE public.expenses ALTER COLUMN branch_id SET DEFAULT %L',
        v_main_branch
    );

    ALTER TABLE public.sales
    ALTER COLUMN branch_id SET NOT NULL;

    ALTER TABLE public.expenses
    ALTER COLUMN branch_id SET NOT NULL;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'sales_branch_id_fkey'
          AND conrelid = 'public.sales'::regclass
    ) THEN
        ALTER TABLE public.sales
        ADD CONSTRAINT sales_branch_id_fkey
        FOREIGN KEY (branch_id)
        REFERENCES public.branches(id);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'expenses_branch_id_fkey'
          AND conrelid = 'public.expenses'::regclass
    ) THEN
        ALTER TABLE public.expenses
        ADD CONSTRAINT expenses_branch_id_fkey
        FOREIGN KEY (branch_id)
        REFERENCES public.branches(id);
    END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS idx_sales_branch_date
ON public.sales(branch_id, sale_date DESC);

CREATE INDEX IF NOT EXISTS idx_expenses_branch_date
ON public.expenses(branch_id, expense_date DESC);


-- ------------------------------------------------------------
-- 5. CORRECT OPENING BALANCES
-- ------------------------------------------------------------

ALTER TABLE public.account_opening_balances
ADD COLUMN IF NOT EXISTS branch_id UUID;

UPDATE public.account_opening_balances
SET branch_id = (
    SELECT id
    FROM public.branches
    WHERE branch_code = 'MAIN'
)
WHERE branch_id IS NULL;

ALTER TABLE public.account_opening_balances
ALTER COLUMN branch_id SET NOT NULL;

-- Remove the old global UNIQUE(payment_method) constraint.
DO $$
DECLARE
    v_constraint RECORD;
BEGIN
    FOR v_constraint IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid =
            'public.account_opening_balances'::regclass
          AND contype = 'u'
          AND pg_get_constraintdef(oid) = 'UNIQUE (payment_method)'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.account_opening_balances DROP CONSTRAINT %I',
            v_constraint.conname
        );
    END LOOP;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS
idx_opening_balance_branch_method
ON public.account_opening_balances(
    branch_id,
    payment_method
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'opening_balances_branch_id_fkey'
          AND conrelid =
              'public.account_opening_balances'::regclass
    ) THEN
        ALTER TABLE public.account_opening_balances
        ADD CONSTRAINT opening_balances_branch_id_fkey
        FOREIGN KEY (branch_id)
        REFERENCES public.branches(id);
    END IF;
END;
$$;


-- ------------------------------------------------------------
-- 6. CONFIGURABLE TAX SETTINGS
-- ------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.tax_settings (
    id SMALLINT PRIMARY KEY DEFAULT 1
        CHECK (id = 1),

    tax_name TEXT NOT NULL DEFAULT 'Tax',

    tax_rate NUMERIC(7,4) NOT NULL DEFAULT 0
        CHECK (tax_rate >= 0 AND tax_rate <= 100),

    tax_mode TEXT NOT NULL DEFAULT 'exclusive'
        CHECK (tax_mode IN ('inclusive', 'exclusive')),

    enabled BOOLEAN NOT NULL DEFAULT FALSE,

    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.tax_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;


-- ------------------------------------------------------------
-- 7. TAX SNAPSHOT FIELDS ON SALES
-- ------------------------------------------------------------

ALTER TABLE public.sales
ADD COLUMN IF NOT EXISTS tax_enabled BOOLEAN
    NOT NULL DEFAULT FALSE;

ALTER TABLE public.sales
ADD COLUMN IF NOT EXISTS tax_name TEXT;

ALTER TABLE public.sales
ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(7,4)
    NOT NULL DEFAULT 0
    CHECK (tax_rate >= 0 AND tax_rate <= 100);

ALTER TABLE public.sales
ADD COLUMN IF NOT EXISTS tax_mode TEXT
    NOT NULL DEFAULT 'exclusive'
    CHECK (tax_mode IN ('inclusive', 'exclusive'));

ALTER TABLE public.sales
ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(14,2)
    NOT NULL DEFAULT 0
    CHECK (taxable_amount >= 0);

ALTER TABLE public.sales
ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(14,2)
    NOT NULL DEFAULT 0
    CHECK (tax_amount >= 0);

-- Existing sales were recorded without tax.
-- Preserve their original totals and record a zero-tax snapshot.
UPDATE public.sales
SET tax_enabled = FALSE,
    tax_rate = 0,
    tax_mode = 'exclusive',
    tax_amount = 0,
    taxable_amount = subtotal - discount;


-- ------------------------------------------------------------
-- 8. UPDATED AT TRIGGERS
-- ------------------------------------------------------------

DROP TRIGGER IF EXISTS branches_updated_at
ON public.branches;

CREATE TRIGGER branches_updated_at
BEFORE UPDATE ON public.branches
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();


DROP TRIGGER IF EXISTS tax_settings_updated_at
ON public.tax_settings;

CREATE TRIGGER tax_settings_updated_at
BEFORE UPDATE ON public.tax_settings
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();


-- ------------------------------------------------------------
-- 9. SECURITY AND ROW LEVEL SECURITY
-- ------------------------------------------------------------

ALTER TABLE public.branches
ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.tax_settings
ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_only
ON public.branches;

CREATE POLICY admin_only
ON public.branches
FOR ALL
TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));


DROP POLICY IF EXISTS admin_only
ON public.tax_settings;

CREATE POLICY admin_only
ON public.tax_settings
FOR ALL
TO authenticated
USING ((SELECT public.is_admin()))
WITH CHECK ((SELECT public.is_admin()));


GRANT SELECT, INSERT, UPDATE, DELETE
ON public.branches
TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
ON public.tax_settings
TO authenticated;


-- ------------------------------------------------------------
-- 10. UPDATE ACCOUNTING VIEWS
-- ------------------------------------------------------------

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

    COALESCE(p.amount_paid, 0)::NUMERIC(14,2)
        AS amount_paid,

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
    END AS payment_status,

    s.branch_id,
    s.tax_enabled,
    s.tax_name,
    s.tax_rate,
    s.tax_mode,
    s.taxable_amount,
    s.tax_amount

FROM public.sales s

LEFT JOIN public.v_sale_payments p
ON p.sale_id = s.id

LEFT JOIN public.v_sale_refunds r
ON r.sale_id = s.id;


-- Cashbook includes opening balances as a distinct
-- transaction type, not as sales revenue.

DROP VIEW IF EXISTS public.v_cashbook;

CREATE VIEW public.v_cashbook
WITH (security_invoker = true)
AS

SELECT
    p.payment_date AS transaction_date,
    'payment'::TEXT AS transaction_type,
    p.payment_method,
    p.amount AS inflow,
    0::NUMERIC(14,2) AS outflow,
    s.receipt_number AS reference,
    s.customer_name AS description,
    s.branch_id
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
    r.reason,
    s.branch_id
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
    e.description,
    e.branch_id
FROM public.expenses e

UNION ALL

SELECT
    ob.effective_date::TIMESTAMPTZ,
    'opening_balance'::TEXT,
    ob.payment_method,
    ob.opening_amount,
    0::NUMERIC(14,2),
    'OPENING BALANCE'::TEXT,
    'Opening balance'::TEXT,
    ob.branch_id
FROM public.account_opening_balances ob;


-- ------------------------------------------------------------
-- 11. INDEXES
-- ------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_sales_tax_enabled
ON public.sales(tax_enabled);

CREATE INDEX IF NOT EXISTS idx_opening_balances_branch
ON public.account_opening_balances(branch_id);


COMMIT;

-- ============================================================
-- END OF PHASE 1 MIGRATION
-- ============================================================
