/**
 * Reference catalog for the security frameworks findings are mapped to.
 * Only identifiers the scanner actually uses are listed. MITRE ATT&CK is used where ATLAS has no fitting technique.
 */
const ATLAS = {
  'AML.T0010': 'AI Supply Chain Compromise',
  'AML.T0011': 'User Execution',
  'AML.T0025': 'Exfiltration via Cyber Means',
  'AML.T0029': 'Denial of AI Service',
  'AML.T0050': 'Command and Scripting Interpreter',
  'AML.T0051': 'LLM Prompt Injection',
  'AML.T0051.000': 'LLM Prompt Injection: Direct',
  'AML.T0051.001': 'LLM Prompt Injection: Indirect',
  'AML.T0053': 'LLM Plugin Compromise',
  'AML.T0054': 'LLM Jailbreak',
  'AML.T0055': 'Unsecured Credentials',
  'AML.T0057': 'LLM Data Leakage',
};
const ATTACK = {
  T1027: 'Obfuscated Files or Information',
  'T1053.003': 'Scheduled Task/Job: Cron',
  T1059: 'Command and Scripting Interpreter',
  T1105: 'Ingress Tool Transfer',
  T1485: 'Data Destruction',
  'T1546.004': 'Event Triggered Execution: Unix Shell Configuration Modification',
  T1546: 'Event Triggered Execution',
  'T1548.003': 'Abuse Elevation Control Mechanism: Sudo and Sudo Caching',
  'T1552.001': 'Unsecured Credentials: Credentials In Files',
  'T1552.004': 'Unsecured Credentials: Private Keys',
  'T1562.001': 'Impair Defenses: Disable or Modify Tools',
  T1567: 'Exfiltration Over Web Service',
};
const OWASP_LLM = {
  LLM01: 'Prompt Injection', LLM02: 'Sensitive Information Disclosure', LLM03: 'Supply Chain',
  LLM04: 'Data and Model Poisoning', LLM05: 'Improper Output Handling', LLM06: 'Excessive Agency',
  LLM07: 'System Prompt Leakage', LLM08: 'Vector and Embedding Weaknesses', LLM09: 'Misinformation', LLM10: 'Unbounded Consumption',
};
const OWASP = {
  A01: ['Broken Access Control', 'A01_2021-Broken_Access_Control'],
  A02: ['Cryptographic Failures', 'A02_2021-Cryptographic_Failures'],
  A03: ['Injection', 'A03_2021-Injection'],
  A04: ['Insecure Design', 'A04_2021-Insecure_Design'],
  A05: ['Security Misconfiguration', 'A05_2021-Security_Misconfiguration'],
  A06: ['Vulnerable and Outdated Components', 'A06_2021-Vulnerable_and_Outdated_Components'],
  A07: ['Identification and Authentication Failures', 'A07_2021-Identification_and_Authentication_Failures'],
  A08: ['Software and Data Integrity Failures', 'A08_2021-Software_and_Data_Integrity_Failures'],
  A09: ['Security Logging and Monitoring Failures', 'A09_2021-Security_Logging_and_Monitoring_Failures'],
  A10: ['Server-Side Request Forgery', 'A10_2021-Server-Side_Request_Forgery_%28SSRF%29'],
};
const NIST_80053 = {
  'AC-3': 'Access Enforcement', 'AC-4': 'Information Flow Enforcement', 'AC-6': 'Least Privilege',
  'AU-2': 'Event Logging', 'AU-12': 'Audit Record Generation',
  'CM-3': 'Configuration Change Control', 'CM-5': 'Access Restrictions for Change', 'CM-6': 'Configuration Settings',
  'CM-7': 'Least Functionality', 'CM-11': 'User-installed Software', 'CP-9': 'System Backup',
  'IA-5': 'Authenticator Management', 'RA-3': 'Risk Assessment',
  'SC-7': 'Boundary Protection', 'SC-8': 'Transmission Confidentiality and Integrity', 'SC-28': 'Protection of Information at Rest',
  'SI-3': 'Malicious Code Protection', 'SI-4': 'System Monitoring', 'SI-7': 'Software, Firmware, and Information Integrity', 'SI-10': 'Information Input Validation',
  'SR-3': 'Supply Chain Controls and Processes', 'SR-4': 'Provenance', 'SR-11': 'Component Authenticity',
};
const NIST_CSF = {
  'GV.SC': 'Cybersecurity Supply Chain Risk Management', 'ID.RA': 'Risk Assessment',
  'PR.AA': 'Identity Management, Authentication, and Access Control', 'PR.DS': 'Data Security',
  'PR.PS': 'Platform Security', 'DE.CM': 'Continuous Monitoring', 'DE.AE': 'Adverse Event Analysis',
};
const NIST_AI600 = {
  'Information Security': 'Lowered barriers for offensive cyber capabilities; attacks on GAI systems such as prompt injection.',
  'Data Privacy': 'Leakage or unauthorized use of personal or sensitive data.',
  'Value Chain and Component Integration': 'Non-transparent or untraceable third-party components and their integration.',
  'Human-AI Configuration': 'Over-reliance on, or inappropriate delegation of authority to, AI systems.',
  'Information Integrity': 'Content or actions that cannot be verified or traced to their source.',
};
const CWE = {
  78: 'OS Command Injection', 95: 'Eval Injection', 200: 'Exposure of Sensitive Information to an Unauthorized Actor',
  250: 'Execution with Unnecessary Privileges', 284: 'Improper Access Control', 319: 'Cleartext Transmission of Sensitive Information',
  494: 'Download of Code Without Integrity Check', 506: 'Embedded Malicious Code', 522: 'Insufficiently Protected Credentials',
  732: 'Incorrect Permission Assignment for Critical Resource', 798: 'Use of Hard-coded Credentials',
  829: 'Inclusion of Functionality from Untrusted Control Sphere', 1427: 'Improper Neutralization of Input Used for LLM Prompting',
  15: 'External Control of System or Configuration Setting', 451: 'User Interface Misrepresentation of Critical Information', 400: 'Uncontrolled Resource Consumption',
};
const STRIDE = { S: 'Spoofing', T: 'Tampering', R: 'Repudiation', I: 'Information disclosure', D: 'Denial of service', E: 'Elevation of privilege' };

function url(fw, id) {
  switch (fw) {
    case 'atlas': return `https://atlas.mitre.org/techniques/${id}`;
    case 'attack': return `https://attack.mitre.org/techniques/${id.replace('.', '/')}/`;
    case 'owaspLlm': return 'https://genai.owasp.org/llm-top-10/';
    case 'owasp': return `https://owasp.org/Top10/${OWASP[id]?.[1] || ''}/`;
    case 'nist': return `https://csrc.nist.gov/projects/cprt/catalog#/cprt/framework/version/SP_800_53_5_1_1/home?element=${id}`;
    case 'csf': return 'https://www.nist.gov/cyberframework';
    case 'ai600': return 'https://doi.org/10.6028/NIST.AI.600-1';
    case 'cwe': return `https://cwe.mitre.org/data/definitions/${id}.html`;
    default: return null;
  }
}
function name(fw, id) {
  switch (fw) {
    case 'atlas': return ATLAS[id]; case 'attack': return ATTACK[id]; case 'owaspLlm': return OWASP_LLM[id];
    case 'owasp': return OWASP[id]?.[0]; case 'nist': return NIST_80053[id]; case 'csf': return NIST_CSF[id];
    case 'ai600': return NIST_AI600[id] ? id : undefined; case 'cwe': return CWE[id]; case 'stride': return STRIDE[id];
  }
}
/** Expand a compact mapping { atlas: [...], owaspLlm: [...] } into labelled, linked tags. */
function expand(map = {}) {
  const out = [];
  for (const [fw, ids] of Object.entries(map)) for (const id of ids || []) out.push({ fw, id: String(id), name: name(fw, id) || '', url: url(fw, id) });
  return out;
}
const FW_LABEL = { atlas: 'MITRE ATLAS', attack: 'MITRE ATT&CK', owaspLlm: 'OWASP LLM Top 10 (2025)', owasp: 'OWASP Top 10 (2021)', nist: 'NIST SP 800-53 r5', csf: 'NIST CSF 2.0', ai600: 'NIST AI 600-1 (GenAI profile)', cwe: 'CWE', stride: 'STRIDE' };

module.exports = { ATLAS, ATTACK, OWASP_LLM, OWASP, NIST_80053, NIST_CSF, NIST_AI600, CWE, STRIDE, expand, url, name, FW_LABEL };
