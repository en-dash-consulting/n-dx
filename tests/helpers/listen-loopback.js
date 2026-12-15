/** Start a required fixture. A denied bind must fail the test immediately. */
export function listenLoopback(server) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail({ code: "ETIMEDOUT" }), 5000);
    function cleanup() {
      clearTimeout(timer);
      server.off("error", fail);
      server.off("listening", ready);
    }
    function fail(cause) {
      cleanup();
      server.close();
      reject(new Error(`Required loopback fixture unavailable (${cause.code ?? cause.message})`, { cause }));
    }
    function ready() {
      cleanup();
      resolve(server.address().port);
    }
    server.once("error", fail);
    server.once("listening", ready);
    try {
      server.listen(0, "127.0.0.1");
    } catch (error) {
      fail(error);
    }
  });
}
