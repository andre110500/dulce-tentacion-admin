import { v2 as cloudinary } from "cloudinary";

console.log("🔵 Function loaded");

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
});

// NUEVO: Cloudinary puede devolver el codigo HTTP y el mensaje en el error raiz o anidados
// dentro de error.error (por ejemplo en un recurso inexistente, 404). Esta ayuda normaliza
// ambos casos y evita loguear el objeto completo, que puede incluir credenciales.
const getCloudinaryErrorInfo = (error) => ({
    httpCode: error?.http_code ?? error?.error?.http_code,
    message: error?.error?.message || error?.message || "Unknown error",
});

export const handler = async (event) => {
    console.log("🟢 Function invoked");

    // NUEVO: soporte para GET. Devuelve el hash de sincronizacion guardado en Cloudinary
    // para una imagen (por ejemplo id=flavours-menu-2 o id=kiosk-flavours-menu-2).
    // El admin usa este dato para saber si la copia publicada coincide con los datos actuales.
    if (event.httpMethod === "GET") {
        try {
            const id = event.queryStringParameters?.id;

            if (!id) {
                return {
                    statusCode: 400,
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ error: "No id provided" }),
                };
            }

            try {
                // Lee el recurso desde la API Admin de Cloudinary para acceder a su context.
                const resource = await cloudinary.api.resource(`menu-${id}`);
                const hash = resource.context?.custom?.menuHash || null;

                return {
                    statusCode: 200,
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ hash }),
                };
            } catch (error) {
                const errorInfo = getCloudinaryErrorInfo(error);

                // NUEVO: si la imagen todavia no existe en Cloudinary, devolvemos hash null
                // (no es un error de red) para que el admin la marque como desincronizada.
                if (errorInfo.httpCode === 404) {
                    return {
                        statusCode: 200,
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ hash: null }),
                    };
                }

                throw new Error(errorInfo.message);
            }
        } catch (error) {
            // NUEVO: solo logueamos un mensaje limpio (sin request_options ni credenciales).
            console.error("🔥 ERROR READING MENU HASH:", error?.message || "Unknown error");

            return {
                statusCode: 500,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ error: error?.message || "Unknown error" }),
            };
        }
    }

    try {
        console.log("ENV CHECK:", {
            cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
            api_key_exists: !!process.env.CLOUDINARY_API_KEY,
            api_secret_exists: !!process.env.CLOUDINARY_API_SECRET,
        });

        console.log("Raw event.body:", event.body);

        const parsedBody = JSON.parse(event.body || "{}");
        console.log("Parsed body keys:", Object.keys(parsedBody));

        // NUEVO: ademas de image e id, leemos el hash de los datos que generaron la imagen.
        // Es opcional para no romper otras subidas (por ejemplo imágenes de productos o carteles).
        const { image, id, hash } = parsedBody;

        if (!image) {
            console.log("❌ No image received");
            throw new Error("No image provided");
        }

        if (!id) {
            console.log("❌ No id received");
            throw new Error("No id provided");
        }

        console.log(`📤 Uploading to Cloudinary for id: ${id}`);

        // NUEVO: opciones de subida compartidas, con el hash guardado en Cloudinary context
        // si fue enviado. Asi el admin puede compararlo despues con los datos actuales.
        // Cloudinary actualiza el context al sobreescribir la imagen con overwrite: true.
        const uploadOptions = {
            public_id: `menu-${id}`, // 🔥 dinámico por id
            overwrite: true,
            invalidate: true,
        };

        if (hash) {
            uploadOptions.context = `menuHash=${hash}`;
        }

        const result = await cloudinary.uploader.upload(image, uploadOptions);

        console.log("✅ Upload success!");
        console.log("Cloudinary response:", {
            public_id: result.public_id,
            version: result.version,
            secure_url: result.secure_url,
        });

        return {
            statusCode: 200,
            body: JSON.stringify({ url: result.secure_url }),
        };

    } catch (error) {
        console.error("🔥 ERROR UPLOADING IMAGE:");
        console.error(error);

        return {
            statusCode: 500,
            body: JSON.stringify({
                error: error.message,
                stack: error.stack,
            }),
        };
    }
};

