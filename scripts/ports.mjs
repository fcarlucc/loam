// Choosing the port the app listens on. Used by scripts/dev.mjs.
import net from "node:net";

// Does something answer on this port, on IPv4 or IPv6 localhost?
function answers(port) {
  const probe = (host) =>
    new Promise((resolve) => {
      const socket = net.connect({ port, host });
      const done = (taken) => {
        socket.destroy();
        resolve(taken);
      };
      socket.setTimeout(500, () => done(false));
      socket.once("connect", () => done(true));
      socket.once("error", () => done(false));
    });
  return Promise.all([probe("127.0.0.1"), probe("::1")]).then((results) => results.includes(true));
}

// Could Next listen on it? A port can be held by something that accepts no connection (the local end of a
// connection going out): nothing answers there, yet listening on it fails.
function canListen(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

// Next only checks the address it binds to (127.0.0.1), so a server on the same port elsewhere (another dev
// server on *:3000, say) would keep answering http://localhost. So a port is taken if something answers on it
// at either address, or if it can't be listened on. One check after the other: the second one listens for a
// moment, and the first would find it.
export async function portTaken(port) {
  return (await answers(port)) || !(await canListen(port));
}

// The first port nobody uses, from `start` on. After `span` busy ports it gives up and returns `start`: Next
// then says what is wrong with it.
export async function freePort(start, span = 50) {
  for (let port = start; port < start + span; port++) if (!(await portTaken(port))) return port;
  return start;
}
