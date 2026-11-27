#!/bin/sh
set -eu

if [ -z "${UMAMI_SCRIPT_URL:-}" ] || [ -z "${UMAMI_WEBSITE_ID:-}" ]; then
    exit 0
fi

# Render from the original on every start, including container restarts.
awk '
    function escape_attribute(value) {
        gsub(/&/, "\\&amp;", value)
        gsub(/"/, "\\&quot;", value)
        gsub(/</, "\\&lt;", value)
        gsub(/>/, "\\&gt;", value)
        return value
    }

    /^[[:space:]]*<\/head>$/ {
        printf "    <script defer src=\"%s\" data-website-id=\"%s\"", \
            escape_attribute(ENVIRON["UMAMI_SCRIPT_URL"]), \
            escape_attribute(ENVIRON["UMAMI_WEBSITE_ID"])
        if (ENVIRON["UMAMI_DOMAINS"] != "")
            printf " data-domains=\"%s\"", escape_attribute(ENVIRON["UMAMI_DOMAINS"])
        print "></script>"
    }
    { print }
' /etc/nginx/index.html > /usr/share/nginx/html/index.html
