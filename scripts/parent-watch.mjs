// Loaded into the app's server before anything else (node --import): ends it when the launcher is gone.
//
// The launcher holds the other end of a pipe (file descriptor 3) and never writes to it. However the launcher
// ends, kill -9 included, the system closes that pipe, and the server learns it has been left alone: without
// this it would go on running, holding the port and the database, with nobody to stop it.
import net from "node:net";

if (process.env.LOAM_PARENT_PIPE === "3") {
  // Only for the server itself: what it starts in turn inherits the option, not the pipe.
  delete process.env.LOAM_PARENT_PIPE;
  const pipe = new net.Socket({ fd: 3, readable: true, writable: false });
  let ending = false;
  const end = () => {
    if (ending) return;
    ending = true;
    process.kill(process.pid, "SIGTERM");
    // The server leads a process group of its own: what doesn't stop when asked is ended with it.
    setTimeout(() => {
      try {
        process.kill(-process.pid, "SIGKILL");
      } catch {
        process.exit(1);
      }
    }, 5000).unref();
  };
  pipe.on("end", end).on("close", end).on("error", end);
  pipe.resume();
  pipe.unref();
}
