-- Take the draft labels off the live cleaner and customer agreements. Updated in place on purpose, so nobody
-- has to sign again; the rest of the wording is unchanged and still tracked internally as awaiting legal review.
UPDATE marketplace_agreements
SET title = replace(title, ' (draft)', ''),
    body = replace(body, E'DRAFT FOR LEGAL REVIEW. Not final wording.\n\n', '')
WHERE is_current AND kind IN ('cleaner', 'customer');
