DROP TABLE "com_tomaxikz_databaseseverywhere_tether_forwards";
DROP TABLE "com_tomaxikz_databaseseverywhere_tether_links";
DROP TABLE "com_tomaxikz_databaseseverywhere_tether_nodes";
DROP TABLE "com_tomaxikz_databaseseverywhere_tether_authority";

UPDATE "com_tomaxikz_databaseseverywhere_proxy_members" SET "state" = 'syncing' WHERE "state" = 'not_running';
ALTER TABLE "com_tomaxikz_databaseseverywhere_proxy_members"
    DROP CONSTRAINT "com_tomaxikz_databaseseverywhere_proxy_members_state_check";
ALTER TABLE "com_tomaxikz_databaseseverywhere_proxy_members"
    ADD CONSTRAINT "com_tomaxikz_databaseseverywhere_proxy_members_state_check"
    CHECK ("state" IN ('syncing', 'ready', 'failed'));
