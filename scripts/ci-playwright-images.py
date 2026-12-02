"""Make read-only OCI manifests from the pinned official Playwright amd64 layers."""

import base64
import hashlib
import json
import sys
from urllib.request import Request, urlopen

REGISTRY = "https://mcr.microsoft.com/v2/playwright"
MANIFEST_TYPE = "application/vnd.oci.image.manifest.v1+json"
CONFIG_TYPE = "application/vnd.oci.image.config.v1+json"
PLAYWRIGHT_VERSION = "1.65.1"
# This linux/amd64 manifest belongs to the pinned noble image index for PLAYWRIGHT_VERSION.
UPSTREAM = "sha256:766137e2d9caad4744187e53cdc89320ba6f2eb57cff097374020944b44dd0a9"
# Build input used to assemble the system-dependency layer. CI installs its own locked CLI.
CLI_ARCHIVE = "sha256:9e0eed0efbea1fa9e728dd871b007c05163dec7ef7fdab23b353652d842e347a"
CHROMIUM = "sha256:16013128adc12408994436e79a979c00444d275883a39ed170fb00ff95c9e193"
WEBKIT = "sha256:80e9d9e1b5bbe54a8ce0b223013d7cfdb3dcadb5dce77a24f7ad852216685223"
FIREFOX = "sha256:47752f912df11e40e8aa4458765dea5bc3f7203289565aac58d3e22c3ca01c93"


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def pinned_json(path, expected):
    request = Request(f"{REGISTRY}/{path}/{expected}", headers={"Accept": MANIFEST_TYPE})
    with urlopen(request, timeout=10) as response:
        data = response.read()
    if digest(data) != expected:
        raise ValueError(f"Unexpected digest for {path}/{expected}")
    return json.loads(data)


def encode(value):
    return json.dumps(value, separators=(",", ":")).encode()


def profile(source, upstream_config, omit):
    layers = source["layers"]
    diff_ids = upstream_config["rootfs"]["diff_ids"]
    if len(layers) != len(diff_ids) or not omit.issubset({layer["digest"] for layer in layers}):
        raise ValueError("Layer selection does not match the pinned upstream image")

    selected = [i for i, layer in enumerate(layers) if layer["digest"] not in omit]
    config = encode({
        "architecture": upstream_config["architecture"],
        "os": upstream_config["os"],
        "config": upstream_config["config"],
        "rootfs": {"type": "layers", "diff_ids": [diff_ids[i] for i in selected]},
    })
    manifest = encode({
        "schemaVersion": 2,
        "mediaType": MANIFEST_TYPE,
        "config": {"mediaType": CONFIG_TYPE, "size": len(config), "digest": digest(config)},
        "layers": [layers[i] for i in selected],
    })

    # nginx serves the two small metadata objects on loopback. Docker retrieves
    # the actual compressed layers directly from MCR and checks their digests.
    locations = []
    for kind, mime, data in (("manifests", MANIFEST_TYPE, manifest), ("blobs", CONFIG_TYPE, config)):
        key = digest(data)
        # The immutable metadata payloads are emitted as literal nginx strings.
        value = data.decode()
        if any(c in value for c in ("'", "$", "\\")):
            raise ValueError("Unexpected character in OCI metadata")
        locations.append(f"""
        location = /v2/playwright/{kind}/{key} {{
            default_type {mime};
            add_header Docker-Content-Digest {key};
            return 200 '{value}';
        }}""")
    nginx = """
pid browser-image.pid;
error_log stderr;
events {}
http {
    access_log off;
    client_body_temp_path client_temp;
    proxy_temp_path proxy_temp;
    fastcgi_temp_path fastcgi_temp;
    uwsgi_temp_path uwsgi_temp;
    scgi_temp_path scgi_temp;
    server {
        listen 127.0.0.1:5099;
        location = /v2/ { return 200 '{}'; }
        location ~ ^/v2/playwright/blobs/(sha256:[0-9a-f]+)$ {
            return 307 https://mcr.microsoft.com/v2/playwright/blobs/$1;
        }
        """ + "".join(locations) + """
        location / { return 404; }
    }
}"""
    return {
        "version": PLAYWRIGHT_VERSION,
        "image": "127.0.0.1:5099/playwright@" + digest(manifest),
        "nginx": base64.b64encode(nginx.encode()).decode(),
        "bytes": sum(layers[i]["size"] for i in selected),
    }


if __name__ == "__main__":
    source = pinned_json("manifests", UPSTREAM)
    config = pinned_json("blobs", source["config"]["digest"])
    if (config["architecture"], config["os"]) != ("amd64", "linux"):
        sys.exit("Expected linux/amd64 Playwright image")
    print(encode(profile(source, config, {CLI_ARCHIVE, FIREFOX, CHROMIUM, WEBKIT})).decode())
