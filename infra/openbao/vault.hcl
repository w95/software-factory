# OpenBao, the factory's secrets vault. The same file is used in Docker and in a cluster.
# Everything in "initialize" runs once, at the very first start. Values come from the environment.
ui = true
listener "tcp" {
  address     = "0.0.0.0:8200"
  tls_disable = true   # it is only reachable on this machine, or inside the cluster
}
storage "postgresql" {}   # its address comes from BAO_PG_CONNECTION_URL
seal "static" {
  current_key_id = "factory-1"
  current_key    = "env://VAULT_KEY"
}
# Every request goes to the container's log. Values are scrambled in it.
audit "file" "log" {
  options = { file_path = "stdout" }
}

initialize "factory" {
  request "keys" {
    operation = "update"
    path      = "sys/mounts/kv"
    data      = { type = "kv", options = { version = "2" } }
  }
  # The engine can only read the factory's own keys.
  request "engine-policy" {
    operation = "update"
    path      = "sys/policies/acl/engine"
    data = { policy = <<-EOT
      path "kv/data/factory/*" { capabilities = ["read"] }
      path "kv/metadata/factory/*" { capabilities = ["list"] }
    EOT
    }
  }
  request "admin-policy" {
    operation = "update"
    path      = "sys/policies/acl/admin"
    data = { policy = <<-EOT
      path "*" { capabilities = ["create", "read", "update", "patch", "delete", "list", "sudo"] }
    EOT
    }
  }
  request "logins" {
    operation = "update"
    path      = "sys/auth/userpass"
    data      = { type = "userpass" }
  }
  request "admin" {
    operation = "update"
    path      = "auth/userpass/users/admin"
    data = {
      password       = { eval_source = "env", eval_type = "string", env_var = "VAULT_ADMIN_PASSWORD" }
      token_policies = ["admin"]
      token_ttl      = "1h"
    }
  }
  request "engine" {
    operation = "update"
    path      = "auth/userpass/users/engine"
    data = {
      password       = { eval_source = "env", eval_type = "string", env_var = "VAULT_ENGINE_PASSWORD" }
      token_policies = ["engine"]
      token_ttl      = "10m"
    }
  }
}
