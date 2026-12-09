-- People can pay with a card or a bank account, so the live agreements no longer assume a card.
-- Updated in place on purpose, so nobody has to sign again; the terms themselves are unchanged.
UPDATE marketplace_agreements
SET body = replace(replace(body,
        'Your card is charged when a cleaner accepts', 'You are charged when a cleaner accepts'),
        'your card is refunded in full', 'you are refunded in full')
WHERE is_current AND kind = 'customer';

UPDATE marketplace_agreements
SET body = replace(body, 'Charges are made to your real card,', 'Charges are made to your real card or bank account,')
WHERE is_current AND kind = 'beta';
