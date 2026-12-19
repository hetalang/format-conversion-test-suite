#!/usr/bin/env node

const path = require('node:path');
const { runSbmlReport } = require('../scripts/run-sbml-report');
const { runSbmlDynmsrSimulation } = require('../scripts/run-sbml-dynmsr-simulation');
const { runSbmlHetaSimulatorSimulation } = require('../scripts/run-sbml-hetasimulator-simulation');
const { runSbmlDbsolveSimulation } = require('../scripts/run-sbml-dbsolve-simulation');

function parseOptions(argumentsList) {
  const options = {};

  for (const argument of argumentsList) {
    const match = /^--([^=]+)=(.*)$/.exec(argument);
    if (match) {
      options[match[1]] = match[2];
      continue;
    }

    const flagMatch = /^--([^=]+)$/.exec(argument);
    if (!flagMatch) {
      throw new Error(`Invalid option: ${argument}`);
    }
    options[flagMatch[1]] = 'true';
  }

  return options;
}

function printUsage() {
  console.log('Usage:');
  console.log('  fcts sbml-dbsolve-simulation --source=<index> --target=<directory> --dbsolve=<exe> [--julia=<exe>] [--skip=<number>] [--limit=<number>]');
  console.log('  fcts sbml-heta-dbsolve-simulation --source=<index> --target=<directory> --dbsolve=<exe> [--input-field=sbmlL2V1Path|sbmlL2V5Path|sbmlL3V1Path|sbmlL3V2Path] [--julia=<exe>] [--skip=<number>] [--limit=<number>] [--skip-component-tags=<tag,...>] [--skip-test-tags=<tag,...>]');
  console.log('  fcts sbml-report --source=<index> --target=<directory> [--input-field=<field>] [--concurrency=<number>] [--skip=<number>] [--limit=<number>] [--skip-component-tags=<tag,...>] [--skip-test-tags=<tag,...>]');
  console.log('  fcts sbml-dynmsr-simulation --source=<index> --target=<directory> [--input-field=sbmlL2V5Path|sbmlL3V1Path|sbmlL3V2Path] [--concurrency=<number>] [--skip=<number>] [--limit=<number>] [--skip-component-tags=<tag,...>] [--skip-test-tags=<tag,...>]');
  console.log('  fcts sbml-hetasimulator-simulation --source=<index> --target=<directory> [--input-field=sbmlL2V5Path|sbmlL3V1Path|sbmlL3V2Path] [--concurrency=<number>] [--skip=<number>] [--limit=<number>] [--skip-component-tags=<tag,...>] [--skip-test-tags=<tag,...>] [--useCSwitcher]');
}

async function main() {
  const [command, ...argumentsList] = process.argv.slice(2);

  if (command === 'sbml-heta-dbsolve-simulation') {
    await runSbmlDbsolveSimulation(parseOptions(argumentsList), path.resolve(__dirname, '..'), { viaHeta: true });
    return;
  }

  if (command === 'sbml-dbsolve-simulation') {
    await runSbmlDbsolveSimulation(parseOptions(argumentsList), path.resolve(__dirname, '..'));
    return;
  }

  if (command === 'sbml-report') {
    await runSbmlReport(parseOptions(argumentsList), path.resolve(__dirname, '..'));
    return;
  }

  if (command === 'sbml-dynmsr-simulation') {
    await runSbmlDynmsrSimulation(parseOptions(argumentsList), path.resolve(__dirname, '..'));
    return;
  }

  if (command === 'sbml-hetasimulator-simulation') {
    await runSbmlHetaSimulatorSimulation(parseOptions(argumentsList), path.resolve(__dirname, '..'));
    return;
  }

  printUsage();
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(`fcts failed: ${error.message}`);
  process.exitCode = 1;
});
