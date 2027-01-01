# Putting linkding live

How the factory puts a merged change of `w95/linkding` live, and takes it back when it fails. **Set up on 1 January 2027**, and the stage `live` is in every
path of `factory.yaml`. This folder is public: no key, no address of the server and no domain belongs in it.

| File | Where it goes |
| --- | --- |
| `deploy.yaml` | `.github/workflows/deploy.yaml` in `w95/linkding` |
| `linkding-deploy` | `/usr/local/bin/linkding-deploy` on the server, owner root, mode 755 |
| `linkding.yaml` | Into the cluster |

How it goes: the factory merges, then asks GitHub for a deployment of exactly that commit. GitHub starts the workflow, which builds the image and tells the server
the commit through SSH. The server changes one Deployment. The factory then looks itself at `/health`, runs the hidden tests there, and asks for a deployment of the version from before if one fails.

## Set it up once, in this order

Done for `w95/linkding`. Kept for a second copy, or to build it again.

1. **The factory's GitHub app:** Settings > Developer settings > GitHub Apps > the app > Permissions, set Deployments to "Read and write", save. Accept the
   new permission under Settings > Applications. The factory cannot do this itself.
2. **The cluster, as root.** Make the test accounts first, with values of your own. Tokens have at most 40 characters. The same values go into the vault in step 5.
   ```sh
   umask 077                               # accounts.env: ANNA_TOKEN, ANNA_PASSWORD, BEN_TOKEN, BEN_PASSWORD, ADMIN_TOKEN, ADMIN_PASSWORD, one NAME=value on each line
   openssl rand -hex 20                    # a good value. Make a new one for each
   kubectl create namespace linkding-live
   kubectl -n linkding-live create secret generic test-accounts --from-env-file=accounts.env
   sed "s/SERVER_ADDRESS/$PUBLIC_ADDRESS/" linkding/deploy/linkding.yaml | kubectl apply -f -
   ```
   The pod waits for its image until the first deployment. To apply the file again later, also replace `COMMIT` by the commit that is live. Otherwise linkding stops.
3. **A user on the server** for the workflow only, without a password and without sudo: `useradd --create-home --shell /bin/bash linkding-deploy`. Install the script, and write
   `kubeconfig` (mode 600) into the user's home, with the token and the certificate from the Secret `deployer-token` and the cluster's address on the server itself.
   Make a new SSH key with `ssh-keygen -t ed25519`, and write its public half into the user's `.ssh/authorized_keys`, on one line:
   ```
   restrict,command="/usr/local/bin/linkding-deploy" ssh-ed25519 AAAA...
   ```
   GitHub's machines must reach the SSH port. The firewall and the SSH settings may need a change for that.
4. **`w95/linkding` on GitHub:** make the environment `production` under Settings > Environments, without reviewers and without a rule for branches, because the factory names a commit and
   not a branch. Give it three secrets: `DEPLOY_KEY` (the private half), `DEPLOY_KNOWN_HOSTS` (the line of `ssh-keyscan`, compared with the server's real key) and
   `DEPLOY_TARGET` (`linkding-deploy@` and the server). Then merge `deploy.yaml` into `master`. The factory's app may not change workflows, so a person does that.
   The first run of the workflow makes the package `linkding`. If it is private, make it public, or give the namespace a key to read it.
5. **The vault:** `keys set` for each name under `live.values` in `products/linkding.yaml`, then `cluster up`.
6. **Turn it on:** `live` stands after `after-merge` in each path of `factory.yaml`, also in `repair`. Without it in `repair`, an approved repair would be merged and never reach the live product.
   Only new runs have the stage. A run that began before keeps the path it began with.

## The address for people

`public_name: linkding` in `products/linkding.yaml` gives linkding the address `linkding.` and the domain of the previews, behind the same login at Cloudflare. The record `*`, the
certificate and the application there cover it already. A deployment of the factory makes the way in by itself. The side of linkding is not the factory's, so root does two steps, once:

```sh
# Let the pod "sites" in, next to the engine. Nothing restarts.
kubectl -n linkding-live patch networkpolicy linkding --type=json -p '[{"op":"replace","path":"/spec/ingress","value":[{"from":[{"namespaceSelector":{"matchLabels":{"kubernetes.io/metadata.name":"factory"}},"podSelector":{"matchExpressions":[{"key":"app","operator":"In","values":["engine","sites"]}]}}],"ports":[{"port":9090}]}]}]'
# Your own account. Not anna, ben or admin: each deployment makes those anew.
kubectl -n linkding-live exec -it deploy/linkding -c linkding -- python manage.py createsuperuser
```

linkding needs no setting for its address: its server reads from the request that it came through https, so it takes its own forms and refuses those of other pages. Tried on 1 January 2027
with the image that was live. Anything that cannot pass Cloudflare's login, such as linkding's browser extension, does not work there.

## The first release

The factory goes back only to a version that it put live itself and saw working. The test deployment of `8d9a0f3db4a5` is not in its list of releases, so **the first
release cannot go back**, neither by itself nor when you ask. If it fails, the factory changes nothing more, says what answers now and asks you: `retry` or `stop`.
Until you answer, nothing else goes live. linkding may be down during that time, because the old version stops before the new one starts.
Begin with a small change, and stay near. To go back by hand, a person asks GitHub for a deployment of the commit from before:
```sh
gh api repos/w95/linkding/deployments --input - <<<'{"ref":"COMMIT","environment":"production","auto_merge":false,"required_contexts":[]}'
```
Answer `stop` first. The factory does not see what a person deploys: for it the release stays failed, and the next one asks before it brings that change along.

## What keeps it apart

- **gVisor** gives linkding a kernel of its own. It has no right in the cluster, small limits, and a volume of its own.
- **Network:** only the factory's engine and the pod `sites`, which brings people from outside, reach it. It reaches public addresses on ports 80 and 443 and two public name servers, but no private address, no other namespace and not the server.
- **The key in GitHub** can do one thing: put a commit live that is on `master` of `w95/linkding`. Behind it stands a user who can change one Deployment. The namespace refuses pods that
  want the server's files or devices.
- **The accounts anna, ben and admin** are deleted and made anew at each deployment, with everything the tests saved. Do not use these names yourself.

## Good to know

- linkding has one SQLite file, so the old version stops before the new one starts. Each deployment is a short break.
- Going back changes the program, not the data. If a change touched `bookmarks/migrations/`, the factory does not go back by itself, it asks you.
- **No backup:** nothing copies the volume yet. Do that before you keep anything there that you would miss.
- People reach it from outside only after the steps under "The address for people".
- A failed deployment tells the public log only that it failed. The reason is in `/home/linkding-deploy/state/last.log`.

## Tried, and not tried

The image was built from the real code and started with the same commands, rights and limits in Docker on 31 December: `/health` said the commit, the accounts worked, and a second
deployment replaced them. The script ran in tests with a pretend cluster.

On 1 January 2027 one real deployment of `8d9a0f3db4a5` went through, asked for with the factory's GitHub app: the workflow, the SSH way, gVisor, the accounts and the network rules worked.

**Not tried:** a release by the factory itself, with its look at the version and the hidden tests there, and going back. GitHub's documents do not say clearly from which
commit it takes a workflow that a deployment starts. The test deployed the newest commit of `master`, so it does not show that. Commits before `8d9a0f3db4a5` do not have
the workflow, so do not count on going back to one of them.
