import Toybox.Communications;
import Toybox.Lang;

// All talk with the Quarc Home service (server.mjs, one folder up). A fixed
// shared token (Secrets.TOKEN) stands in for pairing.
module Api {

    typedef Answer as Method(code as Number, data as Dictionary or String or Null) as Void;

    function get(path as String, callback as Answer) as Void {
        request(Communications.HTTP_REQUEST_METHOD_GET, path, null, callback);
    }

    function post(path as String, body as Dictionary<Object, Object> or Null, callback as Answer) as Void {
        request(Communications.HTTP_REQUEST_METHOD_POST, path, body, callback);
    }

    // Returns at once; the answer arrives later as callback(code, data).
    function request(verb as Communications.HttpRequestMethod, path as String,
            body as Dictionary<Object, Object> or Null, callback as Answer) as Void {
        var headers = { "Authorization" => "Bearer " + Secrets.TOKEN };
        if (verb == Communications.HTTP_REQUEST_METHOD_POST) {
            headers.put("Content-Type", Communications.REQUEST_CONTENT_TYPE_JSON);
        }
        Communications.makeWebRequest(
            Config.SERVER_URL + "/api/" + path,
            body,
            {
                :method => verb,
                :headers => headers,
                :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
            },
            callback
        );
    }

    // A failed request in words. Negative codes come from the watch-phone link,
    // positive ones from the server or what stands in front of it.
    function describe(code as Number, data as Dictionary or String or Null, device as String) as String {
        // Our service explains itself in an "error" field; anything else answering
        // in its place does not.
        var error = data instanceof Dictionary ? data["error"] : null;
        if (code == 401) { return "Bad token"; }
        if (code == 404) {
            // The simulator also gives 404 when nothing answers at the address.
            var unknown = error instanceof String && error.equals("not found");
            return unknown ? "Update server" : "Can't reach server";
        }
        if (code == 502) { return error == null ? "Server down" : "Cloud error"; }
        if (code == 503) { return device + " offline"; }
        if (code == 501) { return "Not set up"; }
        if (code == 424) { return "Log in again"; }
        if (code == -104) { return "No phone"; }
        if (code < 0) { return "No link (" + code + ")"; }
        return "Server error " + code;
    }
}
