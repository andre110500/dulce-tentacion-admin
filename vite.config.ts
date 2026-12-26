import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { v2 as cloudinary } from "cloudinary";

const uploadMenuPath = "/.netlify/functions/upload-menu";

// Lee el body manualmente porque este middleware corre dentro de Vite y no tiene express.json().
const readRequestBody = (req) =>
  new Promise<string>((resolve, reject) => {
    let body = "";

    req.on("data", (chunk) => {
      body += chunk;
    });

    req.on("end", () => resolve(body));
    req.on("error", reject);
  });

// NUEVO: normaliza el error de Cloudinary para leer el codigo HTTP y el mensaje tanto si
// vienen en el error raiz como anidados en error.error (por ejemplo, recurso no encontrado 404).
const getCloudinaryErrorInfo = (error) => {
  if (!error || typeof error !== "object") {
    return { httpCode: undefined, message: String(error) };
  }

  const cloudinaryError = error as {
    http_code?: unknown;
    message?: unknown;
    error?: { http_code?: unknown; message?: unknown };
  };

  return {
    httpCode: cloudinaryError.http_code ?? cloudinaryError.error?.http_code,
    message: String(
      cloudinaryError.error?.message || cloudinaryError.message || "Error de Cloudinary"
    ),
  };
};

const maskSensitiveText = (value) =>
  String(value).replace(/api_key\s+["']?[^"'\s,}]+/gi, "api_key [hidden]");

const getErrorDetails = (error) => {
  if (error && typeof error === "object") {
    const maybeError = error as {
      name?: unknown;
      message?: unknown;
      http_code?: unknown;
      error?: unknown;
      stack?: unknown;
    };

    return {
      name: String(maybeError.name || "CloudinaryError"),
      message: maskSensitiveText(
        maybeError.message || maybeError.error || "Image upload failed"
      ),
      httpCode: maybeError.http_code,
      stack: typeof maybeError.stack === "string" ? maybeError.stack : undefined,
      raw: maskSensitiveText(JSON.stringify(error)),
    };
  }

  if (!(error instanceof Error)) {
    return {
      message: "Image upload failed",
      raw: String(error),
    };
  }

  return {
    name: error.name,
    message: maskSensitiveText(error.message),
    httpCode: "http_code" in error ? error.http_code : undefined,
    stack: error.stack,
  };
};

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // Carga tambien variables sin prefijo VITE_ para poder usar secretos de Cloudinary solo en el servidor local.
  const env = loadEnv(mode, process.cwd(), "");

  return {
    plugins: [
      react(),
      {
        name: "local-netlify-upload-menu",
        configureServer(server) {
          // En local Vite responde la misma ruta que Netlify usa en produccion.
          server.middlewares.use(uploadMenuPath, async (req, res) => {
            let uploadDebug = {};

            console.log("[upload-menu:local] Request received", {
              method: req.method,
              url: req.url,
            });

            // NUEVO: en desarrollo tambien respondemos GET para consultar el hash guardado en
            // Cloudinary. Debe coincidir con el comportamiento de netlify/functions/upload-menu.js.
            if (req.method === "GET") {
              try {
                if (
                  !env.CLOUDINARY_CLOUD_NAME ||
                  !env.CLOUDINARY_API_KEY ||
                  !env.CLOUDINARY_API_SECRET
                ) {
                  res.statusCode = 500;
                  res.setHeader("Content-Type", "application/json");
                  res.end(JSON.stringify({
                    error: "Cloudinary no está configurado. Agrega CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY y CLOUDINARY_API_SECRET en .env.development",
                  }));
                  return;
                }

                cloudinary.config({
                  cloud_name: env.CLOUDINARY_CLOUD_NAME,
                  api_key: env.CLOUDINARY_API_KEY,
                  api_secret: env.CLOUDINARY_API_SECRET,
                });

                // El middleware recibe la URL relativa a la ruta base; el id llega como ?id=...
                const requestUrl = new URL(req.url || "/", "http://localhost");
                const id = requestUrl.searchParams.get("id");

                if (!id) {
                  res.statusCode = 400;
                  res.setHeader("Content-Type", "application/json");
                  res.end(JSON.stringify({ error: "No id provided" }));
                  return;
                }

                try {
                  const resource = await cloudinary.api.resource(`menu-${id}`);
                  const hash = resource.context?.custom?.menuHash || null;

                  res.setHeader("Content-Type", "application/json");
                  res.end(JSON.stringify({ hash }));
                } catch (error) {
                  const errorInfo = getCloudinaryErrorInfo(error);

                  // Si la imagen todavia no existe en Cloudinary, devolvemos hash null
                  // para que el admin la marque como desincronizada (igual que en produccion).
                  if (errorInfo.httpCode === 404) {
                    res.setHeader("Content-Type", "application/json");
                    res.end(JSON.stringify({ hash: null }));
                    return;
                  }

                  // Log limpio: no imprimimos el error completo para no exponer credenciales.
                  console.error("[upload-menu:local] Hash check failed", {
                    httpCode: errorInfo.httpCode,
                    message: errorInfo.message,
                  });

                  res.statusCode = 500;
                  res.setHeader("Content-Type", "application/json");
                  res.end(JSON.stringify({ error: errorInfo.message }));
                  return;
                }
              } catch (error) {
                const details = getErrorDetails(error);
                console.error("[upload-menu:local] Hash check failed", { message: details.message });

                res.statusCode = 500;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({ error: details.message }));
              }
              return;
            }

            if (req.method !== "POST") {
              console.log("[upload-menu:local] Rejected method", req.method);
              res.statusCode = 405;
              res.end(JSON.stringify({ error: "Method not allowed" }));
              return;
            }

            try {
              console.log("[upload-menu:local] Env check", {
                hasCloudName: Boolean(env.CLOUDINARY_CLOUD_NAME),
                hasApiKey: Boolean(env.CLOUDINARY_API_KEY),
                hasApiSecret: Boolean(env.CLOUDINARY_API_SECRET),
              });

              if (
                !env.CLOUDINARY_CLOUD_NAME ||
                !env.CLOUDINARY_API_KEY ||
                !env.CLOUDINARY_API_SECRET
              ) {
                console.warn("[upload-menu:local] Cloudinary env vars not configured, skipping upload");
                res.statusCode = 500;
                res.setHeader("Content-Type", "application/json");
                res.end(JSON.stringify({
                  error: "Cloudinary no está configurado. Agrega CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY y CLOUDINARY_API_SECRET en .env.development",
                }));
                return;
              }

              cloudinary.config({
                cloud_name: env.CLOUDINARY_CLOUD_NAME,
                api_key: env.CLOUDINARY_API_KEY,
                api_secret: env.CLOUDINARY_API_SECRET,
              });

              const rawBody = await readRequestBody(req);
              console.log("[upload-menu:local] Raw body received", {
                bodyLength: rawBody.length,
              });

              const parsedBody = JSON.parse(rawBody);
              // NUEVO: leemos tambien hash para guardarlo en el context de Cloudinary.
              const { image, id, hash } = parsedBody;
              const imagePrefix =
                typeof image === "string" ? image.slice(0, 40) : "";

              uploadDebug = {
                hasCloudName: Boolean(env.CLOUDINARY_CLOUD_NAME),
                hasApiKey: Boolean(env.CLOUDINARY_API_KEY),
                hasApiSecret: Boolean(env.CLOUDINARY_API_SECRET),
                hasImage: Boolean(image),
                imageLength: typeof image === "string" ? image.length : 0,
                imagePrefix,
                id,
                publicId: `menu-${id}`,
                // NUEVO: solo para diagnostico local, nunca se muestra el binario de la imagen.
                hash: hash || null,
              };

              console.log("[upload-menu:local] Parsed body", uploadDebug);

              if (!image) {
                throw new Error("No image provided");
              }

              if (!id) {
                throw new Error("No id provided");
              }

              console.log("[upload-menu:local] Uploading to Cloudinary", {
                publicId: `menu-${id}`,
              });

              // NUEVO: si el cliente envia hash, se guarda en Cloudinary context junto a la imagen.
              const uploadOptions: Record<string, unknown> = {
                public_id: `menu-${id}`,
                overwrite: true,
                invalidate: true,
              };

              if (hash) {
                uploadOptions.context = `menuHash=${hash}`;
              }

              const result = await cloudinary.uploader.upload(image, uploadOptions);

              console.log("[upload-menu:local] Upload success", {
                publicId: result.public_id,
                secureUrl: result.secure_url,
              });

              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ url: result.secure_url }));
            } catch (error) {
              const details = getErrorDetails(error);

              console.error("[upload-menu:local] Upload failed", {
                ...uploadDebug,
                error: details,
              });

              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(
                JSON.stringify({
                  error: details.message,
                  details,
                  debug: uploadDebug,
                })
              );
            }
          });
        },
      },
    ],
  };
});
