const fs = require('node:fs/promises');
const path = require('node:path');
const spawn = require('cross-spawn');
const common = require('./run-sbml-report');
const packageInfo = require('../package.json');
const rel = (a, b) => path.relative(a, b).split(path.sep).join('/');
const solverAccuracy = 1e-10;

function processRun(exe, args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(exe, args, { cwd, windowsHide: true });
    let stdout = ''; let stderr = ''; let error; let timedOut = false;
    child.stdout.on('data', data => { stdout += data; });
    child.stderr.on('data', data => { stderr += data; });
    child.on('error', e => { error = e.message; });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 200000);
    child.on('close', (exitCode, signal) => { clearTimeout(timer); resolve({ args, exitCode, signal, timedOut, ...(error ? { error } : {}), stdout, stderr }); });
  });
}
function table(text, delimiter, label) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) throw new Error(`${label}: missing data`);
  const split = line => (delimiter === '\t' ? line.replace(/\t+$/, '') : line).split(delimiter).map(s => s.trim());
  const headers = split(lines[0]).map(s => s === 'X[0]' || /^time$/i.test(s) ? 'time' : s);
  if (new Set(headers).size !== headers.length) throw new Error(`${label}: duplicate columns`);
  const rows = lines.slice(1).map((line, i) => {
    const cells = split(line);
    if (cells.length !== headers.length || cells.some(s => s === '' || !Number.isFinite(Number(s)))) throw new Error(`${label}: invalid row ${i + 2}`);
    return Object.fromEntries(headers.map((h, n) => [h, Number(cells[n])]));
  });
  return { headers, rows };
}
function compare(reference, actual, settings) {
  const columns = ['time', ...settings.variables];
  const missing = columns.filter(c => !reference.headers.includes(c) || !actual.headers.includes(c));
  if (missing.length) throw new Error(`Missing comparison columns: ${missing.join(', ')}`);
  const { duration, steps } = settings.timeCourse;
  if (actual.rows.length !== steps + 1 || reference.rows.length !== steps + 1) throw new Error(`Expected ${steps + 1} rows, got reference ${reference.rows.length} and simulation ${actual.rows.length}`);
  let comparedValues = 0; let maxAbsoluteError = 0; const failures = [];
  for (let i = 0; i <= steps; i++) {
    const time = duration * i / steps;
    if (Math.abs(actual.rows[i].time - time) > 1e-6 || Math.abs(reference.rows[i].time - time) > 1e-6) throw new Error(`Invalid time grid at row ${i + 1}`);
    for (const variable of settings.variables) {
      const expected = reference.rows[i][variable]; const observed = actual.rows[i][variable];
      const absoluteError = Math.abs(expected - observed); const tolerance = settings.absoluteTolerance + settings.relativeTolerance * Math.abs(expected);
      comparedValues++; maxAbsoluteError = Math.max(maxAbsoluteError, absoluteError);
      if (absoluteError > tolerance && failures.length < 20) failures.push({ row: i + 1, time, variable, expected, actual: observed, absoluteError, tolerance });
    }
  }
  return { status: failures.length ? 'failed' : 'valid', comparedValues, maxAbsoluteError, ...(failures.length ? { failures } : {}) };
}
function convertSpecies(actual, species) {
  const rows = actual.rows.map(row => ({ ...row }));
  for (const [variable, metadata] of Object.entries(species)) {
    if (metadata.modelValue !== 'concentration' || metadata.referenceValue !== 'amount') continue;
    if (!actual.headers.includes(variable) || !actual.headers.includes(metadata.compartment)) throw new Error(`Missing species or compartment column for ${variable}`);
    for (const row of rows) {
      const size = row[metadata.compartment];
      if (!Number.isFinite(size) || size <= 0) throw new Error(`Invalid compartment size for ${variable}: ${metadata.compartment}`);
      row[variable] *= size;
      if (!Number.isFinite(row[variable])) throw new Error(`Non-finite converted value for ${variable}`);
    }
  }
  return { headers: actual.headers, rows };
}
function verifyAmountOutputTypes(xml, species) {
  const zeroDimensional = new Set();
  for (const [, attributes] of xml.matchAll(/<compartment\b([^>]*)>/g)) {
    const id = /\sid\s*=\s*(["'])(.*?)\1/.exec(attributes)?.[2];
    const dimensions = /\sspatialDimensions\s*=\s*(["'])(.*?)\1/.exec(attributes)?.[2];
    if (id && dimensions !== undefined && Number(dimensions) === 0) zeroDimensional.add(id);
  }
  for (const [variable, metadata] of Object.entries(species)) {
    if (metadata.modelValue !== 'amount') continue;
    if (!zeroDimensional.has(metadata.compartment)) {
      throw new Error(`DBSolve output type is unverified for amount-valued species ${variable} in compartment ${metadata.compartment}`);
    }
    if (metadata.referenceValue !== 'amount') {
      throw new Error(`Cannot compare zero-dimensional species ${variable} against a concentration reference`);
    }
  }
}
function safePath(base, value) {
  if (typeof value !== 'string' || path.isAbsolute(value)) throw new Error('Invalid indexed path');
  const resolved = path.resolve(base, value); const relative = path.relative(base, resolved);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Indexed path escapes index directory');
  return resolved;
}
async function runSbmlDbsolveSimulation(options, root) {
  if (!options.source || !options.target || !options.dbsolve) throw new Error('--source, --target and --dbsolve are required');
  if (options.accuracy !== undefined) throw new Error('--accuracy is not supported; DBSolve uses the same solver accuracy for all cases');
  const skip = common.parseNonNegativeInteger(options.skip, '--skip', 0);
  const limit = common.parsePositiveInteger(options.limit, '--limit', undefined);
  const component = common.parseCommaSeparatedValues(options['skip-component-tags'], '--skip-component-tags');
  const test = common.parseCommaSeparatedValues(options['skip-test-tags'], '--skip-test-tags');
  const indexPath = await common.resolveIndexPath(root, options.source);
  const index = JSON.parse(await fs.readFile(indexPath, 'utf8'));
  if (!Array.isArray(index.cases)) throw new Error('Invalid case index');
  if (!index.cases.some(entry => entry.sbmlL2V1Path)) throw new Error('Index has no L2V1 cases; run npm run index:sbml');
  const exe = path.resolve(root, options.dbsolve);
  const help = await processRun(exe, ['--help'], root);
  if (help.exitCode !== 0 || !/import-sbml/.test(help.stdout + help.stderr) || !/solve-ode-to-file/.test(help.stdout + help.stderr)) throw new Error(`DBSolve CLI preflight failed: ${help.error || help.stderr || help.stdout}`);
  const target = common.resolveInsideRepository(root, options.target, '--target');
  const indexDir = path.dirname(indexPath);
  for (const protectedPath of [indexPath, exe]) {
    const relative = path.relative(target, protectedPath);
    if (!relative || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))) throw new Error('--target contains the index or DBSolve executable');
  }
  const selected = index.cases.slice(skip, limit === undefined ? undefined : skip + limit);
  await fs.rm(target, { recursive: true, force: true }); await fs.mkdir(target, { recursive: true });
  const startedAt = new Date().toISOString(); const cases = []; const plotJobs = [];
  for (const entry of selected) {
    const tags = { componentTags: common.findMatchingTags(entry, 'componentTags', component), testTags: common.findMatchingTags(entry, 'testTags', test) };
    let result = { caseId: entry.caseId, synopsis: entry.synopsis || '', status: 'failed', ...(entry.sbmlL2V1Path ? { sourcePath: entry.sbmlL2V1Path } : {}) };
    console.log(`Simulating case ${entry.caseId}...`);
    try {
      if (!/^\d{5}$/.test(entry.caseId)) throw new Error('Invalid case ID');
      if (!entry.sbmlL2V1Path) { result.status = 'not-evaluated'; result.error = { message: 'SBML L2V1 is unavailable' }; cases.push(result); continue; }
      const sim = entry.simulation; const time = sim?.timeCourse;
      if (!time || time.start !== 0 || !(time.duration > 0) || !Number.isInteger(time.steps) || time.steps <= 0) { result.status = 'not-evaluated'; result.error = { message: 'DBSolve requires a zero start, positive duration and positive step count' }; cases.push(result); continue; }
      const species = sim.speciesOutputsByInputField?.sbmlL2V1Path;
      if (!species) throw new Error('Missing L2V1 species metadata; run npm run index:sbml');
      const compartments = Object.values(species).filter(s => s.modelValue === 'concentration' && s.referenceValue === 'amount').map(s => s.compartment);
      const source = safePath(indexDir, entry.sbmlL2V1Path); const reference = safePath(indexDir, sim.referenceResultsPath);
      const dir = path.join(target, entry.caseId); await fs.mkdir(dir, { recursive: true });
      const model = path.join(dir, 'model.slv'); const output = path.join(dir, 'simulation.tsv');
      const importResult = await processRun(exe, ['import-sbml', source, '--output', model], root);
      await fs.writeFile(path.join(dir, 'import.log'), `stdout:\n${importResult.stdout}\nstderr:\n${importResult.stderr}`);
      result.import = { ...importResult, args: importResult.args.map(arg => path.isAbsolute(arg) ? rel(root, arg) : arg), stdout: undefined, stderr: undefined, logPath: rel(target, path.join(dir, 'import.log')) };
      if (await common.fileExists(model)) result.modelPath = rel(target, model);
      if (importResult.exitCode !== 0 || importResult.timedOut || !(await common.fileExists(model)) || (await fs.readFile(model, 'utf8')).split(/\r?\n/)[1] !== 'SLV26.00*') throw new Error('Import failed or produced an invalid SLV file');
      const variables = [...new Set(['X[0]', ...sim.variables, ...compartments])];
      const solve = await processRun(exe, ['solve-ode-to-file', model, '--end', String(time.duration), '--output-interval', String(time.duration / time.steps), '--accuracy', String(solverAccuracy), '--variables', variables.join(','), '--output', output], root);
      await fs.writeFile(path.join(dir, 'solve.log'), `stdout:\n${solve.stdout}\nstderr:\n${solve.stderr}`);
      result.solve = { ...solve, args: solve.args.map(arg => path.isAbsolute(arg) ? rel(root, arg) : arg), stdout: undefined, stderr: undefined, logPath: rel(target, path.join(dir, 'solve.log')) };
      if (await common.fileExists(output)) result.outputs = { simulation: rel(target, output) };
      if (solve.exitCode !== 0 || solve.timedOut || !result.outputs) throw new Error('Simulation failed or produced no output');
      if (Object.values(species).some(s => s.modelValue === 'amount')) {
        verifyAmountOutputTypes(await fs.readFile(source, 'utf8'), species);
      }
      const referenceTable = table(await fs.readFile(reference, 'utf8'), ',', 'reference');
      const rawSimulationTable = table(await fs.readFile(output, 'utf8'), '\t', 'simulation');
      const simulationTable = convertSpecies(rawSimulationTable, species);
      const convertedOutput = path.join(dir, 'simulation.csv');
      const columns = ['time', ...sim.variables];
      if (columns.some(name => !simulationTable.headers.includes(name))) throw new Error('Simulation is missing requested columns');
      await fs.writeFile(convertedOutput, `${columns.join(',')}\n${simulationTable.rows.map(row => columns.map(name => row[name]).join(',')).join('\n')}\n`);
      result.outputs = { simulation: rel(target, convertedOutput), rawSimulation: rel(target, output) };
      result.comparison = compare(referenceTable, simulationTable, sim);
      plotJobs.push({ caseId: entry.caseId, directory: dir, variables: sim.variables, reference: referenceTable.rows, simulation: simulationTable.rows });
      if (result.comparison.status === 'valid') result.status = 'success';
      else result.error = { phase: 'comparison', message: 'Simulation results exceed the Semantic Test Suite tolerances' };
    } catch (error) { result.error = { message: error.message }; }
    cases.push(common.markNotEvaluated(result, tags));
  }
  if (plotJobs.length) {
    const plottedCaseIds = new Set(plotJobs.map(job => job.caseId));
    const inputPath = path.join(target, '.dbsolve-plot-input.json');
    const resultPath = path.join(target, '.dbsolve-plot-result.json');
    let plotFailure;
    try {
      await fs.writeFile(inputPath, JSON.stringify({ cases: plotJobs }));
      console.log(`Generating plots for ${plotJobs.length} cases with Julia...`);
      const plotted = await common.runProcess(options.julia || 'julia', ['--startup-file=no', path.join(root, 'scripts', 'plot-dbsolve-simulation.jl'), inputPath, resultPath], root);
      if (plotted.exitCode !== 0) throw new Error(plotted.error || plotted.stderr || `Julia exited with code ${plotted.exitCode}`);
      const outcomes = JSON.parse(await fs.readFile(resultPath, 'utf8'));
      if (!Array.isArray(outcomes.cases)) throw new Error('Julia returned invalid plot results');
      const byId = new Map(outcomes.cases.map(outcome => [outcome.caseId, outcome]));
      for (const result of cases) {
        if (!plottedCaseIds.has(result.caseId)) continue;
        const outcome = byId.get(result.caseId);
        if (!outcome) { result.plotErrors = ['Julia did not report this case']; continue; }
        const paths = [];
        for (const name of outcome.paths || []) {
          if (/^plot-\d+\.png$/.test(name) && await common.fileExists(path.join(target, result.caseId, name))) paths.push(`${result.caseId}/${name}`);
        }
        if (paths.length) result.simulationPlotPaths = paths;
        if (outcome.errors?.length) result.plotErrors = outcome.errors;
      }
    } catch (error) { plotFailure = error.message; }
    finally { await Promise.all([fs.rm(inputPath, { force: true }), fs.rm(resultPath, { force: true })]); }
    if (plotFailure) {
      console.warn(`Unable to generate DBSolve plots: ${plotFailure}`);
      for (const result of cases) if (plottedCaseIds.has(result.caseId)) result.plotErrors = [plotFailure];
    }
  }
  const succeeded = cases.filter(c => c.status === 'success').length; const failed = cases.filter(c => c.status === 'failed').length; const assessed = succeeded + failed;
  const report = { description: 'DBSolve SBML L2V1 simulations compared with Semantic Test Suite reference results.', generator: { type: 'sbml-dbsolve-simulation', packageName: packageInfo.name, packageVersion: packageInfo.version }, status: failed ? 'completed-with-errors' : 'success', startedAt, completedAt: new Date().toISOString(), command: { source: rel(root, indexPath), target: rel(root, target), inputField: 'sbmlL2V1Path', concurrency: 1, accuracy: solverAccuracy, skip, ...(limit === undefined ? {} : { limit }), ...(component.length ? { skipComponentTags: component } : {}), ...(test.length ? { skipTestTags: test } : {}) }, environment: { simulationBackend: 'DBSolve', executable: exe, testSuite: index.testSuite }, cases };
  await fs.writeFile(path.join(target, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  await fs.writeFile(path.join(target, 'badge.json'), `${JSON.stringify({ schemaVersion: 1, label: report.generator.type, message: `${succeeded}/${assessed}`, color: assessed && succeeded === assessed ? 'brightgreen' : assessed && succeeded / assessed > 0.8 ? 'yellow' : 'red', ...(failed ? { isError: true } : {}), cacheSeconds: 300 }, null, 2)}\n`);
  console.log(`Report written to ${path.join(target, 'report.json')}`);
  return report;
}
module.exports = { runSbmlDbsolveSimulation, table, compare, convertSpecies };
