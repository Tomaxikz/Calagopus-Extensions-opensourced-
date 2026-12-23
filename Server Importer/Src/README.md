# Server Importer for Calagopus

Open **Importer** in the server sidebar to copy files from an SFTP, FTP or SCP host. You can save connection profiles, browse remote files and retry failed transfers.

Wings runs each transfer in an installation container. It downloads files into a staging directory and verifies them before moving them into place.

## Requirements

- Calagopus Panel 1.2.8+ and Wings with the `/script` endpoint.
- The node must be able to reach the remote host and the panel URL (`Admin → Settings` app URL, or the override in the importer settings).
- The node must be able to pull the container image.

## Permissions

The `importer` server permission group has `read` (history and progress), `manage` (profiles, testing and browsing) and `import`. Starting, retrying, cancelling or recovering an import also requires `settings.install`, `files.create`, `files.delete`, `control.start` and `control.stop`.

## Behaviour

- Private, loopback and link-local hosts are refused unless allowed in the importer settings.
- An import stops the server first and can optionally start it afterwards when every file was verified.
- Wiping the server is only offered for a destination of `/` and is skipped automatically when the import is incomplete.
- FTP imports skip symlinks, use size verification and cannot be fully verified.
- Imports with failed files can be retried for only those files while the stored credentials are kept (7 days or until a newer import).
- Jobs whose container exits or stops reporting are marked failed automatically; **Recover** forces that check.

## Admin settings

Open **Tomaxikz Manager → Server Importer** to configure imports and view usage. With dedicated admin routes enabled, **Server Importer** also appears in the admin sidebar. When Core is unavailable, use **Admin → Extensions → Server Importer → Configure**.

## Runtime development

Wings runs the embedded Python package through `runtime/importer.sh`. When adding a Python module, include it in `src/services/runner.rs`. Run the runtime suite with `python3 -B runtime/test_importer.py` from the extension directory.
