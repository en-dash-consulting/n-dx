<?php
if (isset($_SERVER['HTTP_HOST'])) {
    $host = $_SERVER['HTTP_HOST'];
} else {
    $host = 'localhost';
}
include "../config/$host.php";
if (empty($_SERVER['SERVER_NAME'])) {
    $site = 'localhost';
} else {
    $site = $_SERVER['SERVER_NAME'];
}
include "../config/$site.php";
$host = getenv('SITE');
include "../config/$host.php";
