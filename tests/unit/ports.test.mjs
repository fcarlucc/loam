// Choosing a free port (scripts/ports.mjs): every case is built here, none depends on which ports happen to
// be busy on the machine.
import assert from "node:assert/strict";
import { once } from "node:events";
import net from "node:net";
import { test } from "node:test";
import { freePort, portTaken } from "../../scripts/ports.mjs";

const listen = async (port, host = "127.0.0.1") => {
  const server = net.createServer((socket) => socket.on("error", () => {}));
  server.listen(port, host);
  await once(server, "listening");
  return server;
};
const close = (server) => new Promise((resolve) => server.close(resolve));

// Three ports in a row that nothing uses, below the range systems give to outgoing connections.
async function threeFreePorts() {
  for (let attempt = 0; attempt < 200; attempt++) {
    const first = 20_000 + Math.floor(Math.random() * 9_000);
    const servers = [];
    try {
      for (const port of [first, first + 1, first + 2]) servers.push(await listen(port));
      return first;
    } catch {
    } finally {
      await Promise.all(servers.map(close));
    }
  }
  throw new Error("no three free ports in a row");
}

// A port held the way an outgoing connection holds one: the system gave it to the connection as its local
// end, and nothing listens there. Returns the port and a function that lets it go.
async function heldPort() {
  const target = await listen(0);
  const socket = net.connect({ port: target.address().port, host: "127.0.0.1" });
  await once(socket, "connect");
  return {
    port: socket.localPort,
    release: async () => {
      socket.destroy();
      await close(target);
    },
  };
}

test("a port nobody uses is free", async () => {
  const port = await threeFreePorts();
  assert.equal(await portTaken(port), false);
  assert.equal(await freePort(port), port);
});

test("a port something listens on is taken, on IPv4 as on IPv6", async (t) => {
  const port = await threeFreePorts();
  const v4 = await listen(port);
  assert.equal(await portTaken(port), true);
  await close(v4);
  let v6;
  try {
    v6 = await listen(port, "::1");
  } catch {
    return t.skip("no IPv6 on this machine");
  }
  assert.equal(await portTaken(port), true, "a server on ::1 would answer http://localhost too");
  await close(v6);
});

// Whether a held port can still be listened on depends on the system: Linux refuses (the case that failed in
// CI, where the launcher chose such a port and Next could not start), macOS allows it. What must hold
// everywhere is that the launcher never chooses a port Next could not listen on.
const couldListen = async (port) => {
  try {
    await close(await listen(port));
    return true;
  } catch {
    return false;
  }
};

test("a port held by a connection going out is taken wherever it can't be listened on, though nothing answers", async () => {
  const { port, release } = await heldPort();
  try {
    const usable = await couldListen(port);
    if (process.platform === "linux") assert.equal(usable, false, "Linux refuses to listen on a held port");
    assert.equal(await portTaken(port), !usable);
  } finally {
    await release();
  }
});

test("busy ports are skipped, up to the first free one", async () => {
  const port = await threeFreePorts();
  const servers = [await listen(port), await listen(port + 1)];
  try {
    assert.equal(await freePort(port), port + 2);
  } finally {
    await Promise.all(servers.map(close));
  }
});

test("a held port and a listening one after it: the launcher takes neither where the held one is unusable", async () => {
  const held = await heldPort();
  // The port after it is made busy too; if it is busy already, all the better.
  const server = await listen(held.port + 1).catch(() => null);
  try {
    const usable = await couldListen(held.port);
    const chosen = await freePort(held.port);
    if (usable) {
      assert.equal(chosen, held.port);
    } else {
      assert.ok(chosen > held.port + 1, `chose ${chosen}, after ${held.port} (held) and ${held.port + 1} (listening)`);
      assert.equal(await couldListen(chosen), true, "and Next can listen on the port chosen");
    }
    if (process.platform === "linux") assert.equal(usable, false);
  } finally {
    await held.release();
    if (server) await close(server);
  }
});

test("when every port it tries is busy, the first one is returned for Next to complain about", async () => {
  const port = await threeFreePorts();
  const servers = [await listen(port), await listen(port + 1)];
  try {
    assert.equal(await freePort(port, 2), port);
  } finally {
    await Promise.all(servers.map(close));
  }
});
