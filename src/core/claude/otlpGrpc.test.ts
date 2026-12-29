import tls, { type ConnectionOptions } from "node:tls";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type CollectorTls, collectorTlsFixture } from "../../../tests/helpers/collectorTlsFixture";
import { type GrpcStandIn, grpcCollectorStandIn } from "../../../tests/helpers/otlpProto";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { grpcCollector } from "./otlpGrpc";

/**
 * Issue #1149: a secure gRPC channel to a collector named by its IP address
 * sent that address as the TLS server name, which RFC 6066 forbids and
 * Node.js 25 and later refuse, so nothing reached the collector. The channel
 * sends no server name for an IP address and still checks the certificate
 * against it. The collector is a real local grpc-js server over TLS, and
 * every `tls.connect` the channel makes is read as Node received it.
 */

const standIns: GrpcStandIn[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(standIns.splice(0).map((standIn) => standIn.close()));
});

let ipCertificate: CollectorTls;
let localhostCertificate: CollectorTls;
beforeAll(() => {
  ipCertificate = collectorTlsFixture(scratchDir("infinitary-otlp-grpc-ip-tls-"));
  localhostCertificate = collectorTlsFixture(
    scratchDir("infinitary-otlp-grpc-localhost-tls-"),
    "localhost",
  );
});

/** The options of every TLS connection made from here on, as Node received them. */
function tlsConnections(): ConnectionOptions[] {
  const seen: ConnectionOptions[] = [];
  const connect = tls.connect.bind(tls) as (
    options: ConnectionOptions,
    listener?: () => void,
  ) => tls.TLSSocket;
  vi.spyOn(tls, "connect").mockImplementation(((
    options: ConnectionOptions,
    listener?: () => void,
  ) => {
    seen.push(options);
    return connect(options, listener);
  }) as typeof tls.connect);
  return seen;
}

async function secureCollector(certificate: CollectorTls) {
  const standIn = await grpcCollectorStandIn({
    tls: { cert: certificate.serverCert, key: certificate.serverKey },
  });
  standIns.push(standIn);
  return standIn;
}

describe("a secure gRPC channel to an IP-addressed collector", () => {
  it.each<[string, string[] | undefined]>([
    ["the company setup's and Claude's forward", undefined],
    ["the reporting connection's pinned", ["127.0.0.1"]],
  ])("delivers on %s channel with no TLS server name", async (_channel, pinned) => {
    const standIn = await secureCollector(ipCertificate);
    const connections = tlsConnections();
    const collector = grpcCollector(
      standIn.origin,
      tls.createSecureContext({ ca: ipCertificate.ca }),
      () => {},
      pinned,
    );
    const answer = await collector.send("metrics", Buffer.alloc(0), {}, 5_000);
    collector.close();
    expect(answer).toEqual({ code: 0, answered: true });
    expect(standIn.received.map((call) => call.signal)).toEqual(["metrics"]);
    expect(connections.length).toBeGreaterThan(0);
    for (const options of connections) expect(options.servername).toBeUndefined();
  });

  it("still refuses a certificate that does not name the address, as not secure", async () => {
    const standIn = await secureCollector(localhostCertificate);
    const connections = tlsConnections();
    const collector = grpcCollector(
      standIn.origin,
      tls.createSecureContext({ ca: localhostCertificate.ca }),
      () => {},
    );
    const answer = await collector.send("metrics", Buffer.alloc(0), {}, 5_000);
    collector.close();
    expect(answer).toMatchObject({ answered: false, failure: "secure-connection" });
    expect(standIn.calls).toBe(0);
    expect(connections.length).toBeGreaterThan(0);
    for (const options of connections) expect(options.servername).toBeUndefined();
  });
});
