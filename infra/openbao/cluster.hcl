# Added in a cluster only: the engine shows its Kubernetes identity, so no password for the vault is stored there.
initialize "cluster" {
  request "kubernetes" {
    operation = "update"
    path      = "sys/auth/kubernetes"
    data      = { type = "kubernetes" }
  }
  request "kubernetes-config" {
    operation = "update"
    path      = "auth/kubernetes/config"
    data      = { kubernetes_host = "https://kubernetes.default.svc" }
  }
  request "kubernetes-engine" {
    operation = "update"
    path      = "auth/kubernetes/role/engine"
    data = {
      bound_service_account_names      = ["engine"]
      bound_service_account_namespaces = ["factory"]
      audience                         = "openbao"
      token_policies                   = ["engine"]
      token_ttl                        = "10m"
    }
  }
}
