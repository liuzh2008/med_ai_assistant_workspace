const fs = require('fs');

const p = process.env.MD_PATH;
if (!p) {
  console.error('MD_PATH 未设置');
  process.exit(1);
}

let s = fs.readFileSync(p, 'utf8');
let total = 0;

function rep(from, to, label) {
  const n = s.split(from).length - 1;
  if (n > 0) {
    s = s.split(from).join(to);
    total += n;
    console.log(`  ${label || from} -> ${to} : ${n}`);
  }
  return n;
}

// 1. 标题
rep('# 医患沟通话术参谋 · 设计方案', '# 医患沟通支持系统 · 设计方案');

// 2. 版本行（用正则避开引号差异）
const beforeVer = s;
s = s.replace(/（定位重构：从[^）]*）/,
  '（v0.4 命名重构：弃用销售与军事隐喻，全套术语改为中性表述）');
if (s !== beforeVer) { total++; console.log('  版本行已更新'); }

// 3. 少数需要保留语义的特殊处
rep('用话术对付患者', '用套路对付患者');
rep('两套相反的话术', '两套相反的应对');
rep('话术会反向', '建议会反向');

// 4. 术语体系
rep('话术卡', '参考卡');
rep('话术库', '表达参考库');
rep('话术', '表达');

fs.writeFileSync(p, s, 'utf8');
console.log(`\n合计替换 ${total} 处`);
