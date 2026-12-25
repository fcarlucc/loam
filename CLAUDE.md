@AGENTS.md

## Private data

The owner's real chats live in the app's data folder: `~/Library/Application Support/Loam` on macOS,
`~/.local/share/loam` on Linux, and the project's `data/` folder for versions before the move. Never read, copy,
query or print any of them, in any way (Read, shell, node scripts, SQLite, the running app's API).

Never start the app without `LOAM_DATA_DIR` set to a temp folder, as `npm run test:e2e` does: started without it,
the app opens the real chats, and moves a database it finds in `data/` to the data folder.
