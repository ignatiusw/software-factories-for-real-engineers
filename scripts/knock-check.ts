// Checks that each type of Notification, and the Receipt, really arrives. Run by
// a person before a release, through `npm run knock:check`. See docs/knock.md.

try {
  // Imported here because it reads the settings, and throws if some are missing.
  const { checkArrivals } = await import("./knock-arrivals");
  const arrived = await checkArrivals(process.env, console.log);
  console.log(
    arrived
      ? "\nEverything arrived. Now look at the bell: see docs/knock.md."
      : "\nSomething didn't arrive. Knock's dashboard has logs, and docs/knock.md lists what is set by hand."
  );
  process.exitCode = arrived ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

// Makes this a module, which the "await" above needs.
export {};
