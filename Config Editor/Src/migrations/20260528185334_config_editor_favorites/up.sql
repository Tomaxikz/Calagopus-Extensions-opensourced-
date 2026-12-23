CREATE TABLE "dev_tomaxikz_configeditor_favorite_files" (
    "user_uuid" uuid NOT NULL,
    "server_uuid" uuid NOT NULL,
    "file_path" text NOT NULL,
    "created" timestamp DEFAULT now() NOT NULL,
    PRIMARY KEY ("user_uuid", "server_uuid", "file_path")
);

ALTER TABLE "dev_tomaxikz_configeditor_favorite_files"
    ADD CONSTRAINT "dev_tomaxikz_configeditor_favorite_files_user_uuid_users_uuid_fk"
    FOREIGN KEY ("user_uuid") REFERENCES "public"."users"("uuid")
    ON DELETE cascade ON UPDATE no action;

ALTER TABLE "dev_tomaxikz_configeditor_favorite_files"
    ADD CONSTRAINT "dev_tomaxikz_configeditor_favorite_files_server_uuid_servers_uuid_fk"
    FOREIGN KEY ("server_uuid") REFERENCES "public"."servers"("uuid")
    ON DELETE cascade ON UPDATE no action;

CREATE INDEX "dev_tomaxikz_configeditor_favorite_files_user_server_idx"
    ON "dev_tomaxikz_configeditor_favorite_files" ("user_uuid", "server_uuid", "created" DESC);
