package app.hanime.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * The phone's own copy of the signer's build rules, and what a refusal says.
 *
 * MangaSigner updates the signer at runtime by inlining mangafire.to's current
 * polyfill and runtime chunks the same way server/scripts/mangafire-signer.mjs
 * does. These fixtures are the Node test's: if the two builders drift, this
 * catches it before a phone ships a module the page cannot run.
 */
public class MangaSignerTest {

    private static final String RUNTIME_FIXTURE = "var s=1,l=2,o=3;export{s as n,l as r,o as t};";

    private static final String POLYFILL_FIXTURE =
            "import{n as e}from\"./rolldown-runtime-mxtslxy4DilRcmsr.js\";"
                    + "const marker=e;"
                    + "function Mt(){const e=0;try{e=1}catch(e){return e}return TypeError(`Assignment to constant variable.`)}"
                    + "function signA(cfg,getUri){return {url:getUri(cfg)+\"&vrf=ok\"}}"
                    + "function readR(){return {data:{data:[{title:\"Fixture Manga\"}]}}}"
                    + "export{signA as a,readR as r,marker as n};";

    @Test
    public void buildsTheVendoredModuleFromTheTwoChunks() {
        String text = MangaSigner.buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, "abc123");
        assertTrue("an import survived inlining", !text.matches("(?s).*^\\s*import\\s.*"));
        assertTrue("a named export survived the conversion", !text.matches("(?s).*^\\s*export\\s*\\{.*"));
        assertTrue(text.contains("const __rt = (() => {\nvar s=1,l=2,o=3;return { n: s };\n})();"));
        assertTrue(text.contains("const e = __rt.n;"));
        assertTrue(text.contains("Mt(){return new TypeError(`Assignment to constant variable.`)}"));
        assertTrue(text.contains("return { a: signA, r: readR, n: marker };"));
        assertTrue(text.endsWith("export default mfMod;\n"));
        assertTrue(text.contains("// site-build: abc123\n"));
        assertTrue(!MangaSigner.buildVendored(RUNTIME_FIXTURE, POLYFILL_FIXTURE, null).contains("site-build:"));
    }

    @Test
    public void patchesTheNewerFunctionNameProbeShape() {
        String newer = POLYFILL_FIXTURE.replace(
                "function Mt(){const e=0;try{e=1}catch(e){return e}return TypeError(`Assignment to constant variable.`)}",
                "function Mt(){try{(function e(){return e=1,e})()}catch(e){return e}return TypeError(`Assignment to constant variable.`)}");
        String text = MangaSigner.buildVendored(RUNTIME_FIXTURE, newer, "abc123");
        assertTrue(text.contains("Mt(){return new TypeError(`Assignment to constant variable.`)}"));
        assertTrue(!text.contains("(function e(){return e=1,e})()"));
    }

    @Test
    public void refusesAChunkWhoseShapeChanged() {
        String noSigner = POLYFILL_FIXTURE.replace(
                "export{signA as a,readR as r,marker as n};", "export{marker as n};");
        String error = null;
        try {
            MangaSigner.buildVendored(RUNTIME_FIXTURE, noSigner, "abc123");
        } catch (IllegalStateException e) {
            error = e.getMessage();
        }
        assertNotNull("a chunk without the sign export is not a signer", error);
        assertTrue(error, error.contains("no longer exports a"));

        String noProbe = POLYFILL_FIXTURE.replace("const e=0;try{e=1}", "const e=0;");
        String probeError = null;
        try {
            MangaSigner.buildVendored(RUNTIME_FIXTURE, noProbe, "abc123");
        } catch (IllegalStateException e) {
            probeError = e.getMessage();
        }
        assertNotNull("a chunk without the anti-tamper probe is not the known shape", probeError);
        assertTrue(probeError, probeError.contains("anti-tamper probe"));
    }

    @Test
    public void aRefusalKeepsItsOwnWordsAndKnowsARetiredKey() {
        Manga.Refusal retired = new Manga.Refusal(403,
                "{\"message\":\"This page is out of date. Reload it.\",\"code\":\"key_retired\"}");
        assertEquals("upstream HTTP 403", retired.getMessage());
        assertTrue(retired.token());
        assertTrue(retired.retired());

        Manga.Refusal missing = new Manga.Refusal(403, "{\"message\":\"Missing token.\"}");
        assertTrue(missing.token());
        assertFalse(missing.retired());

        Manga.Refusal gone = new Manga.Refusal(404, "not found");
        assertFalse(gone.token());
        assertFalse(gone.retired());
    }
}
