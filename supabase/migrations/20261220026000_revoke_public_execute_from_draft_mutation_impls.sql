-- Forward-only Production parity repair: remove inherited PUBLIC/anon
-- execution on privileged draft mutation implementations. No data is changed.
begin;

-- Keep the draft mutation implementation functions private to trusted callers.
-- The public SECURITY INVOKER wrappers and service-role maintenance path retain
-- their explicit EXECUTE grants; anon must not inherit EXECUTE via PUBLIC.
REVOKE EXECUTE ON FUNCTION private.cancel_journal_draft_impl(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION private.update_cash_document_draft_header_impl(uuid, date, numeric, text, text) FROM PUBLIC;


commit;
