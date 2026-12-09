# nginx-simple-login

A lightweight authentication service backend designed to work
with nginx's auth_request.

![Screenshot](screenshots/login.jpg)

## Features

- auth_request handler,
- Authentication page,
- Local user database,
- Shareable link generation for login-less single file access.


## Usage


### Installation

#### Arch Linux (AUR)

The AUR package (including a systemd unit file) is published under
[`nginx-simple-login`](https://aur.archlinux.org/packages/nginx-simple-login).

Install via
```
aur sync nginx-simple-login
```
or
```
yay -S nginx-simple-login
```

The default configuration path is `/etc/nginx-simple-login/config.yaml`.

#### Manual Installation

1. Clone this repo.

2. Install this package by `pip install .` (recommended to
 install in a `virtualenv`).


### Basic Configuration

1. Create `config.yaml`, follows `config.example.yaml`. A minimal version:
```yaml
user_table: users.yaml
site_name: Restrict Area
logfile: /var/log/nslogin.py
login_life_time: 2592000  # 30 days
```

2. Add user with `nslogin-user` command, e.g.
```bash
nslogin-user --config config.yaml --add --name terry
```

3. Run the daemon by `nslogind --config config.yaml` or through the
systemd unit file.

4. Edit `nginx.conf`,
```nginx
location / {
    auth_request /nslogin/auth;  # <<< insert auth_request at locations that require auth
    root   /srv/http;
    index  index.html index.htm;
}

location ^~ /nslogin {
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;

    location /nslogin/auth {
        proxy_pass http://127.0.0.1:8222/auth;
        proxy_pass_request_body off;
        proxy_set_header Content-Length "";

        # The two lines below are important: without explicit rewrite,
        # anyone can forge these two fields in their header and fool nslogin.
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Original-URI $request_uri;
    }

    location /nslogin {
        rewrite /nslogin/(.*) /$1  break;
        proxy_pass http://127.0.0.1:8222;
    }
}

error_page 401 = @error401;
error_page 403 = @error403;

location @error401 {
    return 302 http://$http_host/nslogin/?redirect=http://$http_host$request_uri;
}
location @error403 {
    return 302 http://$http_host/nslogin/403;
}
```

5. Reload nginx and enjoy.


**Warning:**
 - It is highly advisable to put _nslogin_ behind SSL reverse proxy
as the password of the login form is sent in plaintext.
 - It is also advisable to bind _nslogin_ strictly to localhost.


#### Login Rate Limit

Rate limit can be implemented through nginx's `limit_req`. For example,
 ```nginx
   # in http {}
   limit_req_zone $binary_remote_addr zone=nslogin_auth:10m rate=10r/m;

   # inside location ^~ /nslogin { ... }
   location = /nslogin/login/ {
       limit_req zone=nslogin_auth burst=5 nodelay;
       rewrite /nslogin/(.*) /$1  break;
   }
 ```


### Privilege system

Sometimes one may want to restrict one user to access a specific path. This can
be achieved by the privilege system of _nslogin_.

1. Add user with privilege classes as
```bash
nslogin-user --config config.yaml --add --name terry --privileges A, B
nslogin-user --config config.yaml --add --name alice --privileges A
nslogin-user --config config.yaml --add --name bob --privileges B
```
or, in short,
```bash
nslogin-user -a -n terry -pr A, B
nslogin-user -a -n alice -pr A
nslogin-user -a -n bob -pr B
```

2. Edit `nginx.conf`
```nginx
location /kitchen {
    auth_request /nslogin/auth/A; # <<< 'A' is the privilege requested to access this location
    root   /srv/http;
    index  index.html index.htm;
}
location /bedroom {
    auth_request /nslogin/auth/B; # <<< 'B' is the privilege requested to access this location
    root   /srv/http;
    index  index.html index.htm;
}
```

This configuration allows `alice` to access `/kitchen` and `bob` to access
`/bedroom` and grants `terry` the access to both locations.


### Shareable Link Generation

`nslogin` is equipped with a `/share` endpoint for generating a token for a
temporary shareable link.

Only users with `share` privilege class can generate share token. Also, only
paths whose privilege class is present under configuration item
`shareable_privilege_classes` can be shared.

Usage:

1. Make sure the user is under privilege class `share`:
`nslogin-user -m -n terry -pra share`

2. Make sure the privilege class of the Nginx location to share is added into
the configuration file:

```yaml
shareable_privilege_classes:
 - share-path
```

Also, in Nginx,

```nginx
location /shared-files {
    auth_request /nslogin/auth/share-path;

    # MIME safe guard; only allow access to harmless assets
    types { image/png png; image/jpeg jpg jpeg; application/pdf pdf; ... }
    ...
}
```

3. `POST` to the `share/` endpoint to produce a temporary token:

```bash
% curl -k -L --cookie "token={your login token}" \
        --data-urlencode 'path=/shared-files/movie.mp4' \
        https://localhost/nslogin/share

{"token":"a76155fa44a4e37ec7618966c9140462"}
```

4. Now, the shared file can be accessed with url
`https://localhost/shared-files/movie.mp4?token=a76155fa44a4e37ec7618966c9140462`
without logging in.

**Warning:** When accessing the shareable link, the token will explicitly show
up in the nginx access log. The shared content needs to be placed behind some
nginx safe guards (like the MIME type guard shown above), otherwise one might
share an executable script that anyone with the link can execute on the host.


### Register

Sometimes one would like to allow others to register to the server with a valid
invitation code. Register function can be enabled by putting the following snippet
into the `config.yaml`
```yaml
register:
  enabled: true
  use_invitation_code: true
  dispose_used_invitation_code: true
  invitation_code_file: invitations.yaml
```

where `invitations.yaml` is a list of invitation codes. A handy way to generate
some is
```bash
for i in {1..5}; do echo "- $(dd if=/dev/random bs=9 count=1 2>/dev/null | base64)"; done > invitations.yaml
```

### Escape Request URL
When redirection to the login page, the original URL is passed as a `GET` parameter:
```nginx
    location @error401 {
        return 302 http://$http_host/nslogin/?redirect=http://$http_host$request_uri;
    }
```

If `$request_uri` includes other `GET` parameters, they will be ignored. In
order to properly encode `$request_uri`, one needs to install [lua-nginx-module](
https://github.com/openresty/lua-nginx-module) because nginx doesn't have the ability
to deal with complicated rewrite rules. Then use `rewrite_by_lua_block`:
```nginx
    location @error401 {
        rewrite_by_lua_block {
                return ngx.redirect("http://" .. ngx.var.http_host .. "/nslogin/?redirect=" .. ngx.escape_uri(ngx.var.request_uri))
        }
    }
```

