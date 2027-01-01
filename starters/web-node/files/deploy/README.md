# Putting __ID__ live

What a person sets up once, before the first run that goes live. No key, no address of a server and no domain belongs in this folder.

| File | Where it goes |
| --- | --- |
| `../.github/workflows/deploy.yaml` | Is in place. GitHub starts it for each deployment that the factory asks for |
| `server-deploy` | `/usr/local/bin/__ID__-deploy` on the server, owner root, mode 755 |
| `kubernetes.yaml` | Into the cluster |

How it goes: the factory merges, then asks GitHub for a deployment of exactly that commit. The workflow builds the image and tells the server the commit through SSH.
The server changes one Deployment. Then the factory itself looks at `/version` and `/health`, and runs the hidden tests there.

## Set it up once, in this order

1. **The factory's GitHub app** needs Deployments, "Read and write". `factory github-app` says what is missing.
2. **The cluster, as root:** `kubectl apply -f deploy/kubernetes.yaml`. The pod waits for its image until the first deployment.
   To apply the file again later, first replace `COMMIT` by the commit that is live. Otherwise the product stops.
3. **A user on the server** for the workflow only, without a password and without sudo: `useradd --create-home --shell /bin/bash __ID__-deploy`. Install the script, and write
   `kubeconfig` (mode 600) into the user's home, with the token and the certificate from the Secret `deployer-token` and the cluster's address on the server itself.
   Make a new SSH key with `ssh-keygen -t ed25519`, and write its public half into the user's `.ssh/authorized_keys`, on one line:
   ```
   restrict,command="/usr/local/bin/__ID__-deploy" ssh-ed25519 AAAA...
   ```
   GitHub's machines must reach the SSH port.
4. **__REPOSITORY__ on GitHub:** make the environment `production` under Settings > Environments, without reviewers and without a rule for branches, because the factory names a commit
   and not a branch. Give it three secrets: `DEPLOY_KEY` (the private half), `DEPLOY_KNOWN_HOSTS` (the line of `ssh-keyscan`, compared with the server's real key) and
   `DEPLOY_TARGET` (`__ID__-deploy@` and the server).
5. **The image:** the first deployment makes the package `__IMAGE__`. If it stays private, the cluster needs a key before that deployment: make the secret `images` with
   `kubectl -n __ID__-live create secret docker-registry images --docker-server=ghcr.io` and the name and token of somebody who may only read packages, then `kubectl -n __ID__-live patch serviceaccount default -p '{"imagePullSecrets":[{"name":"images"}]}'`.
6. **If the repository is private,** the script cannot read it yet. Give the user a read-only key (Settings > Deploy keys), and change `origin` in the installed script to the SSH address.

## Good to know

- **The first release cannot go back by itself,** because there is no version from before. If it fails, the factory asks you. Stay near.
- The old version stops before the new one starts, so each deployment is a short break.
- Going back changes the program, not the data.
- **No backup:** nothing copies the volume yet. Do that before you keep anything there that you would miss.
- People cannot reach it from outside yet. That needs an address and a way in, which you choose.
- **If the product must call another service,** open it under `egress` in `kubernetes.yaml`. Open only public addresses: leave out 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16,
  100.64.0.0/10 and the server's own public address. It also needs the two name servers in the file, on port 53.
- A failed deployment tells GitHub only that it failed. The reason is in `/home/__ID__-deploy/state/last.log`.
