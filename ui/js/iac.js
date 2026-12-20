// Cloud & IaC: one click for the everyday Terraform, AWS, Google Cloud, Azure and Kubernetes commands. They run in the terminal,
// so their prompts stay with you: `terraform apply` still asks "yes", logins open the browser. Nothing uses auto-approve.
const IAC = [
  ['Terraform', true, [
    ['init', 'terraform init'], ['validate', 'terraform validate'], ['fmt', 'terraform fmt -recursive'], ['plan', 'terraform plan'],
    ['apply', 'terraform apply'], ['output', 'terraform output'], ['state list', 'terraform state list'], ['workspaces', 'terraform workspace list'],
  ]],
  ['AWS', false, [['who am I', 'aws sts get-caller-identity'], ['config', 'aws configure list'], ['profiles', 'aws configure list-profiles'], ['SSO login', 'aws sso login']]],
  ['Google Cloud', false, [['account', 'gcloud auth list'], ['config', 'gcloud config list'], ['projects', 'gcloud projects list'], ['login', 'gcloud auth login']]],
  ['Azure', false, [['account', 'az account show -o table'], ['subscriptions', 'az account list -o table'], ['login', 'az login']]],
  ['Kubernetes', false, [['context', 'kubectl config current-context'], ['contexts', 'kubectl config get-contexts'], ['nodes', 'kubectl get nodes'], ['pods (all)', 'kubectl get pods -A']]],
]

// Terraform runs in the folder of the open .tf file, otherwise in the project folder
const tfDir = () => active && /\.(tf|tfvars|hcl)$/.test(active.path) && root && isUnder(active.path, root) ? parentOf(active.path) : root

function renderIac() {
  const dir = tfDir()
  $('#iac-body').replaceChildren(...IAC.flatMap(([name, tf, cmds]) => {
    const h = Object.assign(document.createElement('div'), { className: 'iac-head', textContent: name })
    if (tf) h.append(Object.assign(document.createElement('span'), { className: 'muted iac-dir', textContent: dir ? (dir === root ? baseName(root) : dir.slice(root.length + 1)) : 'open a folder', title: dir ?? '' }))
    const grid = document.createElement('div')
    grid.className = 'iac-grid'
    grid.append(...cmds.map(([label, cmd]) => {
      const b = Object.assign(document.createElement('button'), { className: 'iac-btn', textContent: label, title: cmd })
      b.onclick = () => runInTerminal(cmd, tf ? dir : root)
      return b
    }))
    return [h, grid]
  }))
}

const IAC_COMMANDS = IAC.flatMap(([name, tf, cmds]) => cmds.map(([label, cmd]) => [`${name}: ${label}`, '', () => runInTerminal(cmd, tf ? tfDir() : root)]))
