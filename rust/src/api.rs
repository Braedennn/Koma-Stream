use reqwest::{Client, StatusCode};
use serde_json::Value;
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct ApiClient {
    client: Client,
    base: String,
}

impl ApiClient {
    pub fn new(base: impl Into<String>) -> Self {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(90))
            .user_agent(concat!("Koma-Rust/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("valid HTTP client");
        Self {
            client,
            base: base.into().trim_end_matches('/').to_owned(),
        }
    }

    pub fn from_environment() -> Self {
        let default = if cfg!(target_os = "android") {
            "http://127.0.0.1:4180"
        } else {
            "http://127.0.0.1:4000"
        };
        Self::new(std::env::var("KOMA_API_BASE").unwrap_or_else(|_| default.into()))
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    pub fn absolute(&self, path: &str) -> String {
        if path.starts_with("http://") || path.starts_with("https://") {
            path.into()
        } else if path.starts_with('/') {
            format!("{}{path}", self.base)
        } else {
            format!("{}/{path}", self.base)
        }
    }

    pub async fn get(&self, path: &str) -> Result<Value, ApiError> {
        let response = self
            .client
            .get(self.absolute(path))
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| ApiError::network(error))?;
        self.decode(response).await
    }

    pub async fn get_with_deadline(&self, path: &str, wait: Duration) -> Result<Value, ApiError> {
        let response = self
            .client
            .get(self.absolute(path))
            .header(reqwest::header::ACCEPT, "application/json")
            .header("x-koma-deadline", wait.as_millis().to_string())
            .timeout(wait)
            .send()
            .await
            .map_err(|error| ApiError::network(error))?;
        self.decode(response).await
    }

    /// An answer that is read bit by bit, for as long as a whole episode takes.
    pub async fn download(&self, path: &str) -> Result<reqwest::Response, ApiError> {
        let response = self.client.get(self.absolute(path)).timeout(Duration::from_secs(6 * 3600))
            .send().await.map_err(ApiError::network)?;
        if response.status().is_success() { return Ok(response); }
        Err(self.decode(response).await.unwrap_err())
    }

    pub async fn post(&self, path: &str, body: &Value) -> Result<Value, ApiError> {
        let response = self
            .client
            .post(self.absolute(path))
            .json(body)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| ApiError::network(error))?;
        self.decode(response).await
    }

    async fn decode(&self, response: reqwest::Response) -> Result<Value, ApiError> {
        let status = response.status();
        let retry_after = response.headers().get(reqwest::header::RETRY_AFTER)
            .and_then(|value| value.to_str().ok()?.parse().ok());
        let body = response
            .text()
            .await
            .map_err(|error| ApiError::network(error))?;
        let value = serde_json::from_str(&body).unwrap_or(Value::Null);
        if status.is_success() {
            return Ok(value);
        }
        let message = value
            .get("error")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| {
                format!("The Koma server answered with status {}.", status.as_u16())
            });
        Err(ApiError {
            message,
            status: Some(status),
            retry_after,
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ApiError {
    pub message: String,
    pub status: Option<StatusCode>,
    /// Seconds a busy server asked to be left alone.
    pub retry_after: Option<u64>,
}

impl ApiError {
    fn network(error: reqwest::Error) -> Self {
        Self {
            message: if error.is_timeout() {
                "The Koma server took too long to answer.".into()
            } else {
                "Can't reach the Koma server. Check that it's still running.".into()
            },
            status: None,
            retry_after: None,
        }
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for ApiError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn joins_local_api_paths_without_double_slashes() {
        let api = ApiClient::new("http://127.0.0.1:4000/");
        assert_eq!(api.absolute("/api/home"), "http://127.0.0.1:4000/api/home");
        assert_eq!(api.absolute("api/home"), "http://127.0.0.1:4000/api/home");
        assert_eq!(
            api.absolute("https://example.com/image"),
            "https://example.com/image"
        );
    }
}
