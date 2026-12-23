import { readFileSync } from 'node:fs';
import ts from 'typescript';

const workspace = 'src/modules/workspace/session-activity/';
const accounts = 'src/modules/cloud-account/';
const gateway = 'src/modules/proxy-gateway/';
const matching = [
  workspace + 'activity-watcher.ts',
  workspace + 'live-observations.ts',
  accounts + 'utils/manual-account-recommendation.ts',
  accounts + 'utils/minimal-mode-preference.ts',
  accounts + 'utils/quota-windows.ts',
  accounts + 'utils/quota-group-visibility.ts',
];
const sources = [
  ...matching,
  workspace + 'session-details.ts',
  workspace + 'service.ts',
  workspace + 'session-index.ts',
  workspace + 'contracts.ts',
  accounts + 'services/GoogleAPIService.ts',
  accounts + 'types.ts',
  gateway + 'agent-tools/client-config-installation.ts',
  gateway + 'audit/audit-output-modality.ts',
];

function checkCall(file, node) {
  const access = node.expression;
  if (!ts.isPropertyAccessExpression(access)) {
    return;
  }
  const method = access.name.text;
  const receiver = access.expression.getText();
  if (method === 'limit' && file === workspace + 'session-index.ts') {
    return 'Read every eligible summary';
  }
  if (method === 'max') {
    const owner = ts.findAncestor(node, ts.isVariableDeclaration);
    if (owner?.name.getText() === 'CloudOfficialModelIdsSchema' && owner.initializer === node) {
      return 'Keep the full model list';
    }
    const field = ts.findAncestor(node, ts.isPropertyAssignment);
    if (file === workspace + 'contracts.ts' && ['steps', 'index'].includes(field?.name.getText())) {
      return 'Keep the page cursor and step history open-ended';
    }
  }
  if (method !== 'slice') {
    return;
  }
  const [start, end] = node.arguments;
  if (file === workspace + 'session-details.ts' && receiver.endsWith('.turns') && !end) {
    return 'Page turns with both cursor boundaries';
  }
  if (start?.getText() !== '0' || !end) {
    return;
  }
  const owner = ts.findAncestor(node, ts.isFunctionDeclaration);
  if (
    (file === workspace + 'service.ts' && ['children', 'steps'].includes(receiver)) ||
    (file === accounts + 'services/GoogleAPIService.ts' &&
      owner?.name?.text === 'toOfficialModelIds') ||
    (file === gateway + 'agent-tools/client-config-installation.ts' &&
      receiver.includes('process.env.PATH')) ||
    (file === gateway + 'audit/audit-output-modality.ts' && receiver === 'values')
  ) {
    return 'Process the remaining entries in batches';
  }
}

function checkNode(file, node) {
  if (matching.includes(file)) {
    if (
      ts.isRegularExpressionLiteral(node) ||
      ((ts.isNewExpression(node) || ts.isCallExpression(node)) &&
        node.expression.getText() === 'RegExp')
    ) {
      return 'Match tokens and path segments explicitly';
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
      ts.findAncestor(node, ts.isFunctionLike)
    ) {
      return 'Move local business helpers to named functions or owner methods';
    }
  }
  if (ts.isCallExpression(node)) {
    return checkCall(file, node);
  }
}

for (const file of sources) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  const pending = [source];
  while (pending.length) {
    const node = pending.pop();
    const issue = checkNode(file, node);
    if (issue) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      console.error(`${file}:${line + 1} ${issue}`);
      process.exitCode = 1;
    }
    node.forEachChild((child) => {
      pending.push(child);
    });
  }
}
console.log(`Checked ${sources.length} business data and matching paths.`);
