-- The sponsor picks each month's prize-pool amount on the application instead
-- of a fixed price. Applications sent before this agreed to $100, so existing
-- rows take that; new ones always state their own amount.

alter table sponsor_applications add column if not exists monthly_amount integer not null default 100;
alter table sponsor_applications alter column monthly_amount drop default;
alter table sponsor_applications drop constraint if exists sponsor_applications_monthly_amount_check;
alter table sponsor_applications add constraint sponsor_applications_monthly_amount_check
  check (monthly_amount between 50 and 5000);
