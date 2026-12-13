// 한 줄로 저장된 정답 SQL을 읽기 좋게 줄바꿈한다. 표시용이며 채점에는 원문을 사용한다.
const sqlClauses = new Set('SELECT FROM WHERE GROUP HAVING ORDER LIMIT UNION INTERSECT EXCEPT WINDOW WITH'.split(' '));
// 함수 이름과 달리 괄호 앞을 띄워도 뜻이 같은 예약어다.
const sqlSpacedParens = new Set('SELECT FROM JOIN ON WHERE HAVING BY AND OR NOT IN EXISTS AS OVER BETWEEN WHEN THEN ELSE CASE ALL UNION'.split(' '));
const sqlLineWidth = 72;

function sqlTokens(sql) {
  const pattern = /'(?:\\[\s\S]|''|[^'\\])*'|"(?:\\[\s\S]|""|[^"\\])*"|`(?:``|[^`])*`|\/\*[\s\S]*?\*\/|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?(?![\p{L}\p{N}_$])|[\p{L}\p{N}_$@]+|<=>|<=|>=|<>|!=|:=|\|\||&&|\S/giu;
  return [...sql.matchAll(pattern)].map(match => ({text:match[0],word:match[0].toUpperCase(),spaced:/\s/.test(sql[match.index-1]||'')}));
}

function formatSQL(sql) {
  // 힌트 앞의 안내 주석은 그대로 두고, 작성자가 이미 줄을 나눈 SQL은 바꾸지 않는다.
  const lead = sql.match(/^(?:\s*--[^\n]*\n)*/)[0], source = sql.slice(lead.length).trim();
  if (!source || /\n|--|#/.test(source)) return sql;
  const tokens = sqlTokens(source), root = [], stack = [root];
  if (tokens.some(token => /^['"`]$/.test(token.text))) return sql;
  for (const token of tokens) {
    if (token.text === '(') { const group = {...token,group:[]}; stack.at(-1).push(group); stack.push(group.group); }
    else if (token.text === ')') { if (stack.length === 1) return sql; stack.pop(); }
    else stack.at(-1).push(token);
  }
  if (stack.length !== 1) return sql;
  const result = formatQuery(root,0);
  // 공백 외의 차이가 생기면 잘못된 정답을 보여 주지 않도록 원문을 사용한다.
  const same = sqlTokens(result).map(t=>t.text).join('\n') === tokens.map(t=>t.text).join('\n');
  return same ? lead + result : sql;

  function isQuery(nodes) { return ['SELECT','WITH'].includes(nodes[0]?.word) || Boolean(nodes[0]?.group && isQuery(nodes[0].group)); }
  function gap(left,right) {
    const compare = /^(?:[<>=!:]+)$/;
    if (!left || left.text === '.' || /^[.,;]$/.test(right.text)) return '';
    if (left.text === ',' || compare.test(left.text) || compare.test(right.text)) return ' ';
    if (right.group && sqlSpacedParens.has(left.word)) return ' ';
    return right.spaced || left.group && !/^[-+*/%]$/.test(right.text) ? ' ' : '';
  }
  // indent가 없으면 한 줄로, 있으면 긴 서브쿼리를 여러 줄로 쓴다.
  function write(nodes,indent) {
    let text = '';
    for (let index=0; index<nodes.length; index++) {
      const node = nodes[index], end = indent !== undefined && node.word === 'CASE' ? caseEnd(nodes,index) : -1;
      text += gap(nodes[index-1],node);
      if (end > index && write(nodes.slice(index,end+1)).length > 60) { text += writeCase(nodes.slice(index,end+1),indent); index = end; }
      else text += node.group ? writeGroup(node.group,indent) : node.text;
    }
    return text;
  }
  function caseEnd(nodes,start) {
    let depth = 0;
    for (let index=start; index<nodes.length; index++) {
      if (nodes[index].word === 'CASE') depth++;
      if (nodes[index].word === 'END' && !--depth) return index;
    }
    return -1;
  }
  // 지정한 단어가 나올 때마다 나눈다. 중첩된 CASE 안쪽은 나누지 않는다.
  function splitBefore(nodes,words) {
    const parts = [[]]; let depth = 0;
    for (const node of nodes) {
      if (!depth && words.includes(node.word) && parts.at(-1).length) parts.push([]);
      if (node.word === 'CASE') depth++;
      if (node.word === 'END') depth--;
      parts.at(-1).push(node);
    }
    return parts;
  }
  function writeCase(nodes,indent) {
    const inner = ' '.repeat(indent+2), [head,...rest] = splitBefore(nodes.slice(1,-1),['WHEN','ELSE']);
    const branches = head[0].word === 'WHEN' ? [head,...rest] : rest;
    return 'CASE' + (branches === rest ? ' ' + write(head,indent) : '') + branches.map(part => `\n${inner}${write(part,indent+2)}`).join('') + `\n${' '.repeat(indent)}END`;
  }
  function writeGroup(nodes,indent,always=false) {
    const line = `(${write(nodes)})`;
    if (indent === undefined || !always && line.length <= 60) return line;
    const inner = ' '.repeat(indent+2), close = `\n${' '.repeat(indent)})`;
    if (!isQuery(nodes)) {
      const window = ['PARTITION','ORDER'].includes(nodes[0].word) && splitBefore(nodes,['ORDER','ROWS','RANGE']);
      if (window) return '(' + window.map(part => `\n${inner}${write(part,indent+2)}`).join('') + close;
      return nodes[0].word === 'CASE' ? `(\n${inner}${write(nodes,indent+2)}${close}` : `(${write(nodes,indent)})`;
    }
    return `(\n${formatQuery(nodes,indent+2)}${close}`;
  }
  // 쉼표는 앞 항목에, AND·OR는 다음 줄 앞에 둔다. BETWEEN과 CASE 안의 AND는 나누지 않는다.
  function split(nodes,byComma) {
    const parts = [[]]; let cases = 0, between = false;
    for (const node of nodes) {
      if (node.word === 'CASE') cases++;
      if (node.word === 'END') cases--;
      if (node.word === 'BETWEEN') between = true;
      const and = ['AND','OR'].includes(node.word);
      if (!byComma && and && !cases && !between) parts.push([]);
      if (node.word === 'AND') between = false;
      parts.at(-1).push(node);
      if (byComma && node.text === ',') parts.push([]);
    }
    return parts;
  }
  function formatQuery(nodes,indent) {
    const clauses = [], pad = ' '.repeat(indent);
    nodes.forEach((node,index) => {
      const previous = nodes[index-1], next = nodes[index+1];
      const join = ['JOIN','INNER','LEFT','RIGHT','CROSS','NATURAL'].includes(node.word) && !next?.group && !['INNER','LEFT','RIGHT','CROSS','NATURAL','OUTER'].includes(previous?.word)
        || node.word === 'JOIN' && next?.group && !['INNER','LEFT','RIGHT','CROSS','NATURAL','OUTER'].includes(previous?.word);
      if (!clauses.length || join || sqlClauses.has(node.word) && previous?.text !== '.' || ['UNION','INTERSECT','EXCEPT','ALL'].includes(previous?.word) && node.group) clauses.push([]);
      clauses.at(-1).push(node);
    });
    return clauses.map(clause => {
      const word = clause[0].word;
      if (word === 'WITH') {
        const size = clause[1]?.word === 'RECURSIVE' ? 2 : 1;
        return pad + write(clause.slice(0,size)) + ' ' + split(clause.slice(size),true).map(part => part.map((node,index) =>
          gap(part[index-1],node) + (node.group ? writeGroup(node.group,indent,isQuery(node.group)) : node.text)).join('')).join('\n'+pad);
      }
      if (clause.length === 1 && clause[0].group) return pad + writeGroup(clause[0].group,indent,true);
      const line = write(clause,indent);
      if (!line.includes('\n') && indent + line.length <= sqlLineWidth) return pad + line;
      const list = ['SELECT','GROUP','ORDER'].includes(word);
      const size = word === 'SELECT' ? (clause[1]?.word === 'DISTINCT' ? 2 : 1) : list ? 2 : 0;
      const parts = split(clause.slice(size),list);
      if (parts.length === 1) return pad + line;
      const inner = pad + '  ';
      return list ? [pad + write(clause.slice(0,size)),...parts.map(part => inner + write(part,indent+2))].join('\n')
        : parts.map((part,index) => (index ? inner : pad) + write(part,index ? indent+2 : indent)).join('\n');
    }).join('\n');
  }
}
